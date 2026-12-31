import assert from "node:assert/strict";
import type {
  Actor,
  ErrorCode,
  OperationInput,
  OperationName,
  OperationOutput,
  QueryInput,
  QueryName,
  SignalError,
  SignalService,
  WriteOptions,
} from "../../src/contract/index.ts";
import { type CoreOptions, createService } from "../../src/core/index.ts";
import { type Db, openDatabase } from "../../src/db/open.ts";

/** 用真实操作搭出 docs/views.md 第 4 节的标准样例，再按 docs/simulations.md 逐步推演。 */
export class World {
  /** 接口层测试借此让同一组场景改经自己的接口调用。 */
  static transport = (service: SignalService, _db: Db): SignalService => service;

  readonly db: Db;
  readonly service: SignalService;
  clock = Date.parse("2026-01-10T00:00:00.000Z");

  private constructor(db: Db, onCommit?: CoreOptions["onCommit"]) {
    this.db = db;
    const service = createService({ db, now: () => new Date(this.clock), onCommit });
    this.service = World.transport(service, db);
  }

  /** name 形如 codex/a；人只写 lead。 */
  as(name: string) {
    const [handle = "", key = "a"] = name.split("/");
    const actor: Actor = { memberId: handle, session: { key, name } };
    return {
      write: <N extends OperationName>(op: N, input: OperationInput<N>, options?: WriteOptions) => {
        this.clock += 1000;
        return this.service.execute(actor, op, input, options);
      },
      do: async <N extends OperationName>(op: N, input: OperationInput<N>, o?: WriteOptions) =>
        (await this.as(name).write(op, input, o)).data as OperationOutput<N>,
      read: async <N extends QueryName>(query: N, input: QueryInput<N>) =>
        (await this.service.query(actor, query, input)).data,
      /** 被拒绝的操作不改变任何数据，也不产生事件。 */
      rejected: async <N extends OperationName>(
        op: N,
        input: OperationInput<N>,
        code: ErrorCode,
        options?: WriteOptions,
      ) => {
        const before = await this.dump();
        const error = await this.as(name)
          .write(op, input, options)
          .then(
            () => assert.fail(`${op} 应被拒绝：${code}`),
            (e: SignalError) => e,
          );
        assert.equal(error.code, code, `${error.message}\n${error.stack}`);
        assert.deepEqual(await this.dump(), before);
        return error.facts as Record<string, never>;
      },
    };
  }

  async issue(ref: string) {
    return this.as("lead").read("issue.get", { issue: ref });
  }

  async progress(project: string) {
    const { completion } = await this.as("lead").read("project.get", { project });
    return `${completion.done}/${completion.total}`;
  }

  async view(field: "claimable" | "unattended" | "open_question" | "stalled" | "blocked") {
    const { items } = await this.as("lead").read("issue.list", {
      filter: { field, op: "is", value: true },
      sort: [{ field: "identifier", direction: "asc" }],
    });
    return items.map((i) => i.identifier);
  }

  async seq() {
    const { max } = await this.db
      .selectFrom("event")
      .select((eb) => eb.fn.max<number>("seq").as("max"))
      .executeTakeFirstOrThrow();
    return max ?? 0;
  }

  async dump() {
    const tables = [
      "issue",
      "claim",
      "question",
      "delivery",
      "event",
      "session",
      "comment",
    ] as const;
    return Promise.all(tables.map((t) => this.db.selectFrom(t).selectAll().execute()));
  }

  /** 执行一步，核对它产生的事件与「可领取」的进出，写法与推演文档一致。 */
  async step<T>(action: () => Promise<T>, expected: string[]): Promise<T> {
    const [from, before] = [await this.seq(), await this.view("claimable")];
    const result = await action();
    const events = await this.db
      .selectFrom("event")
      .leftJoin("issue", "issue.id", "event.issue_id")
      .select(["event.type", "event.payload", "event.commit_id", "issue.number"])
      .select("event.cause_id")
      .where("event.seq", ">", from)
      .orderBy("event.seq")
      .execute();
    const actual = events.map((e) => {
      const { reason } = JSON.parse(e.payload);
      if (e.type === "claim.ended") return `claim.ended ${reason}`;
      if (e.type === "issue.dependencies_changed") {
        assert.ok(e.cause_id, "依赖事件须指向起因");
        return `${e.type} ${e.number}`;
      }
      return e.type;
    });
    const after = await this.view("claimable");
    actual.push(...before.filter((i) => !after.includes(i)).map((i) => `-${i}`));
    actual.push(...after.filter((i) => !before.includes(i)).map((i) => `+${i}`));
    assert.deepEqual(actual, expected);
    await this.checkInvariants();
    return result;
  }

  /**
   * 进行中 ⇔ 一个有效领取；待审核 ⇔ 一次待验收的交付；已结束 ⇔ 有结束时间。
   * 已结束的周期只含已结束的任务；其余周期与任务的项目同属一个团队。
   */
  async checkInvariants() {
    const rows = await this.db
      .selectFrom("issue")
      .innerJoin("status", "status.id", "issue.status_id")
      .select((eb) => [
        "status.phase",
        "issue.ended_at",
        eb
          .selectFrom("claim")
          .select((c) => c.fn.countAll<number>().as("n"))
          .whereRef("claim.issue_id", "=", "issue.id")
          .where("claim.ended_at", "is", null)
          .as("claims"),
        eb
          .selectFrom("delivery")
          .select((d) => d.fn.countAll<number>().as("n"))
          .whereRef("delivery.issue_id", "=", "issue.id")
          .where("delivery.state", "=", "pending")
          .as("pending"),
      ])
      .execute();
    const cycled = await this.db
      .selectFrom("issue")
      .innerJoin("status", "status.id", "issue.status_id")
      .innerJoin("project", "project.id", "issue.project_id")
      .innerJoin("cycle", "cycle.id", "issue.cycle_id")
      .select(["status.phase", "project.team_id", "cycle.closed_at", "cycle.team_id as owner_id"])
      .execute();
    for (const row of cycled) {
      if (row.closed_at) assert.ok(row.phase === "done" || row.phase === "canceled");
      else assert.equal(row.team_id, row.owner_id);
    }
    for (const row of rows) {
      assert.equal(row.claims, row.phase === "in_progress" ? 1 : 0);
      assert.equal(row.ended_at !== null, row.phase === "done" || row.phase === "canceled");
      assert.equal(row.pending, row.phase === "in_review" ? 1 : 0);
    }
  }

  async claim(session: string, issue: string) {
    return (await this.as(session).do("issue.claim", { issue })).claim.id;
  }

  /** 以最新位置交付。 */
  async deliver(
    session: string,
    claim: string,
    extra: Partial<OperationInput<"delivery.submit">> = {},
  ) {
    const input = { claim, readUpTo: await this.seq(), note: "完成", ...extra };
    return (await this.as(session).do("delivery.submit", input)).delivery.id;
  }

  /** API-7 当前待验收的交付。 */
  async pending(issue: string) {
    const delivery = (await this.issue(issue)).deliveries.find((d) => d.state === "pending");
    assert.ok(delivery);
    return delivery.id;
  }

  static async empty(onCommit?: CoreOptions["onCommit"]): Promise<World> {
    const db = await openDatabase(":memory:");
    const agents = ["codex", "frontend", "review", "design", "copy", "backend"];
    await db
      .insertInto("member")
      .values(
        ["lead", ...agents].map((handle) => ({
          id: handle,
          handle,
          name: handle,
          kind: handle === "lead" ? ("human" as const) : ("agent" as const),
          admin: Number(handle === "lead"),
          created_at: "2026-01-10T00:00:00.000Z",
        })),
      )
      .execute();
    return new World(db, onCommit);
  }

  static async sample(onCommit?: CoreOptions["onCommit"]): Promise<World> {
    const w = await World.empty(onCommit);
    const lead = w.as("lead");
    await lead.do("project.create", { key: "WEB", name: "搜索改版", lead: "me" });
    await lead.do("project.create", { key: "API", name: "接口建设", lead: "me" });
    const group = async (name: string, exclusive: boolean, names: string[]) => {
      const { group: g } = await lead.do("label_group.create", { name, exclusive });
      for (const label of names) await lead.do("label.create", { name: label, group: g.id });
    };
    await group("类型", true, ["功能", "缺陷", "调研"]);
    await group("领域", false, ["前端", "后端", "搜索"]);
    const vocabulary = await lead.read("label.list", {});
    const labels = (...names: string[]) =>
      vocabulary.filter((l) => names.includes(l.name)).map((l) => l.id);

    const create = async (number: number, input: OperationInput<"issue.create">) => {
      // 样例的编号不从 1 开始。
      await w.db
        .updateTable("project")
        .set({ last_number: number - 1 })
        .where("key", "=", input.project)
        .execute();
      await lead.do("issue.create", input);
    };
    const web = { project: "WEB" };
    const api = { project: "API" };
    await create(7, {
      ...api,
      title: "验收高亮字段",
      labels: labels("功能", "后端", "搜索"),
      priority: "high",
    });
    await create(8, {
      ...api,
      title: "统一错误码",
      labels: labels("功能", "后端"),
      priority: "normal",
    });
    await create(40, {
      ...web,
      title: "改版搜索结果页",
      labels: labels("功能", "搜索"),
      priority: "high",
      assignee: "lead",
    });
    await create(41, {
      ...web,
      title: "定义结果页样式",
      parent: "WEB-40",
      labels: labels("功能", "前端", "搜索"),
      priority: "normal",
    });
    await create(42, {
      ...web,
      title: "接入搜索结果高亮",
      parent: "WEB-40",
      labels: labels("功能", "前端", "搜索"),
      priority: "high",
      assignee: "@frontend",
      dependencies: { conditions: [{ upstream: "API-7", field: "verdict", equals: "pass" }] },
    });
    await create(43, {
      ...web,
      title: "确认无结果文案",
      labels: labels("调研", "搜索"),
      priority: "normal",
    });
    await create(44, { ...web, title: "保留旧入口", priority: "low" });
    await create(45, {
      ...web,
      title: "修复移动端菜单",
      labels: labels("缺陷", "前端"),
      priority: "urgent",
    });

    await w.claim("lead", "WEB-40");
    const done = await w.deliver("design/a", await w.claim("design/a", "WEB-41"));
    await lead.do("review.accept", { delivery: done });
    await w.deliver("copy/a", await w.claim("copy/a", "WEB-43"), { reviewer: "lead" });
    await w.as("copy/a").do("question.ask", {
      issue: "WEB-43",
      body: "用哪一版文案？",
      options: ["简短", "带建议"],
      recommended: 1,
      blocking: true,
    });
    await lead.do("issue.cancel", { issue: "WEB-44", reason: "旧入口不再保留" });
    await w.deliver("backend/a", await w.claim("backend/a", "API-7"), { reviewer: "review" });
    await w.checkInvariants();
    assert.deepEqual(await w.view("claimable"), ["API-8", "WEB-45"]);
    assert.deepEqual([await w.progress("WEB"), await w.progress("API")], ["1/4", "0/2"]);
    return w;
  }
}
