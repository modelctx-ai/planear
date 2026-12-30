import { sql } from "kysely";
import type { MemberKind, Phase, Priority } from "../../src/contract/index.ts";
import { type Db, openDatabase } from "../../src/db/open.ts";
import type { Database } from "../../src/db/schema.ts";

export const T0 = "2026-01-10T00:00:00.000Z";

const members: [string, MemberKind][] = [
  ["lead", "human"],
  ["codex", "agent"],
  ["frontend", "agent"],
  ["review", "agent"],
  ["design", "agent"],
  ["copy", "agent"],
  ["backend", "agent"],
];

const labels: Record<string, [group: string, name: string]> = {
  feature: ["类型", "功能"],
  bug: ["类型", "缺陷"],
  research: ["类型", "调研"],
  fe: ["领域", "前端"],
  be: ["领域", "后端"],
  search: ["领域", "搜索"],
};

const issues: [string, string, string | null, Phase, string[], string | null, Priority][] = [
  ["WEB-40", "改版搜索结果页", null, "in_progress", ["feature", "search"], "lead", "high"],
  ["WEB-41", "定义结果页样式", "WEB-40", "done", ["feature", "fe", "search"], "design", "normal"],
  ["WEB-42", "接入搜索结果高亮", "WEB-40", "todo", ["feature", "fe", "search"], "frontend", "high"],
  ["WEB-43", "确认无结果文案", null, "in_review", ["research", "search"], "lead", "normal"],
  ["WEB-44", "保留旧入口", null, "canceled", [], null, "low"],
  ["WEB-45", "修复移动端菜单", null, "todo", ["bug", "fe"], null, "urgent"],
  ["API-7", "验收高亮字段", null, "in_review", ["feature", "be", "search"], "review", "high"],
  ["API-8", "统一错误码", null, "todo", ["feature", "be"], null, "normal"],
];

/** docs/views.md 第 4 节的标准样例。各对象的 ID 即其短码、编号或 handle，便于断言。 */
export async function openSample(): Promise<Db> {
  const db = await openDatabase(":memory:");
  const insert = async (table: keyof Database, rows: object | object[]) => {
    for (const row of [rows].flat()) {
      const columns = Object.keys(row).map((name) => sql.ref(name));
      await sql`insert into ${sql.table(table)} (${sql.join(columns)})
        values (${sql.join(Object.values(row))})`.execute(db);
    }
  };

  await insert(
    "member",
    members.map(([id, kind]) => ({ id, handle: id, name: id, kind, created_at: T0 })),
  );
  await insert(
    "session",
    members.map(([id, kind]) => ({
      id: `${id}/s`,
      member_id: id,
      key: kind === "human" ? "web" : "a",
      created_at: T0,
      last_write_at: T0,
    })),
  );
  for (const key of ["WEB", "API"]) {
    await insert("project", {
      id: key,
      key,
      name: key,
      goal: "",
      description: "",
      links: "[]",
      state: "active",
      lead_id: "lead",
      review_mode: "peer",
      stall_minutes: 120,
      last_number: 0,
      version: 1,
      created_at: T0,
      updated_at: T0,
    });
    const phases: Phase[] = ["backlog", "todo", "in_progress", "in_review", "done", "canceled"];
    await insert(
      "status",
      phases.map((phase, position) => ({
        id: `${key}-${phase}`,
        project_id: key,
        name: phase,
        phase,
        position,
      })),
    );
  }
  await insert("label_group", [
    { id: "类型", name: "类型", exclusive: 1 },
    { id: "领域", name: "领域", exclusive: 0 },
  ]);
  await insert(
    "label",
    Object.entries(labels).map(([id, [group_id, name]]) => ({
      id,
      group_id,
      name,
      description: "",
    })),
  );
  for (const [id, title, parent_id, phase, labelIds, assignee_id, priority] of issues) {
    const [project_id = "", number] = id.split("-");
    await insert("issue", {
      id,
      project_id,
      number: Number(number),
      title,
      description: "",
      acceptance: "",
      status_id: `${project_id}-${phase}`,
      priority,
      creator_id: "lead",
      assignee_id,
      parent_id,
      dependency_mode: "all",
      version: 1,
      created_at: T0,
      updated_at: T0,
    });
    for (const label_id of labelIds) await insert("issue_label", { issue_id: id, label_id });
  }
  await insert("dependency", {
    issue_id: "WEB-42",
    upstream_id: "API-7",
    field: "verdict",
    expected: '"pass"',
    position: 0,
  });
  await insert("claim", {
    id: "claim-40",
    issue_id: "WEB-40",
    session_id: "lead/s",
    read_up_to: 0,
    started_at: T0,
  });
  for (const [issue_id, session_id] of [
    ["WEB-43", "copy/s"],
    ["API-7", "backend/s"],
  ]) {
    await insert("delivery", {
      id: `delivery-${issue_id}`,
      issue_id,
      number: 1,
      session_id,
      note: "",
      evidence: "[]",
      state: "pending",
      seq: 0,
      created_at: T0,
    });
  }
  await insert("question", {
    id: "question-43",
    issue_id: "WEB-43",
    session_id: "copy/s",
    body: "选哪一版？",
    options: "[]",
    blocking: 1,
    addressee_id: "lead",
    state: "open",
    seq: 0,
    created_at: T0,
  });
  return db;
}
