import { Bot, Clipboard, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type {
  Draft,
  Issue,
  IssueDetail,
  LabelRef,
  LinkItem,
  OperationInput,
  Priority,
  Project,
  ReviewMode,
  StatusRef,
  TeamRef,
} from "../../src/contract/index.ts";
import { ApiError, read, readWithPosition, saveDraft, useRead, write } from "./api.ts";
import { Avatar, CycleIcon, Dot, labelColor, PhaseIcon, PriorityIcon } from "./bits.tsx";
import { cycleName, PRIORITIES, REVIEW_MODES } from "./names.ts";
import {
  askText,
  attempt,
  Dialog,
  IconButton,
  type MenuItem,
  openDialog,
  openMenu,
  textOf,
  toast,
} from "./ui.tsx";

type Anchor = Element | null | undefined;
/** 属性菜单只需要列表中的字段，详情页同样适用。 */
type Target = Issue;

const update = (issue: Target, change: Omit<OperationInput<"issue.update">, "issue" | "version">) =>
  attempt(() => write("issue.update", { issue: issue.id, version: issue.version, ...change }));

/* 状态 */

export async function openStatusMenu(issue: Target, anchor?: Anchor) {
  await attempt(async () => {
    const project = await read("project.get", { project: issue.projectId });
    openMenu({
      anchor,
      placeholder: "改变状态",
      items: project.statuses.map((status) => ({
        key: status.id,
        label: status.name,
        icon: <PhaseIcon phase={status.phase} />,
        selected: status.id === issue.status.id,
        run: () => void moveTo(issue, status),
      })),
    });
  });
}

const isOpen = (phase: Issue["phase"]) => phase === "backlog" || phase === "todo";
const isEnded = (phase: Issue["phase"]) => phase === "done" || phase === "canceled";

/** 把目标状态换成对应的真实操作。跨阶段的变化经领取、交付、验收、取消完成，不直接改字段。 */
export async function moveTo(issue: Target, status: Pick<StatusRef, "phase"> & { id?: string }) {
  const { phase } = status;
  if (status.id === issue.status.id) return;
  if (phase === issue.phase || (isOpen(phase) && isOpen(issue.phase))) {
    const id = status.id ?? (await firstStatus(issue, phase));
    if (id && id !== issue.status.id) await update(issue, { status: id });
    return;
  }
  if (phase === "canceled") return cancel(issue);
  if (isEnded(issue.phase)) {
    if (isOpen(phase)) return reopen(issue);
    return toast(`${issue.identifier} 已结束，请先移回待办`, true);
  }
  if (phase === "in_progress") {
    if (issue.phase === "in_review") return withdrawDelivery(issue);
    return claim(issue);
  }
  if (isOpen(phase)) {
    if (issue.claim) return endClaim(issue);
    return review(issue);
  }
  if (issue.phase === "in_review") return review(issue);
  if (issue.phase === "in_progress") return deliver(issue);
  toast(`${issue.identifier} 尚未领取，先移到进行中`, true);
}

async function firstStatus(issue: Target, phase: Issue["phase"]) {
  const project = await read("project.get", { project: issue.projectId });
  return project.statuses.find((s) => s.phase === phase)?.id;
}

export async function claim(issue: Target, startBlockedReason?: string): Promise<unknown> {
  try {
    return await write("issue.claim", {
      issue: issue.id,
      ...(startBlockedReason && { startBlockedReason }),
    });
  } catch (error) {
    if (!startBlockedReason && error instanceof ApiError && error.failure.code === "blocked") {
      return askText(error.message, "仍要开工的理由", "带阻塞开工", (text) => claim(issue, text));
    }
    return attempt(() => Promise.reject(error));
  }
}

/** 自己的领取写交接说明，别人的写收回原因。 */
export async function endClaim(issue: Target) {
  const { claim: held } = issue;
  if (!held) return;
  const me = await read("member.me", {});
  if (held.session.member.id === me.id) {
    askText("释放领取", "做到哪里，下一步是什么", "释放", (note) =>
      write("claim.release", { claim: held.id, note }),
    );
  } else {
    askText("收回领取", "原因", "收回", (reason) =>
      write("claim.revoke", { claim: held.id, reason }),
    );
  }
}

export const cancel = (issue: Target) =>
  askText(`取消 ${issue.identifier}`, "原因", "取消任务", (reason) =>
    write("issue.cancel", { issue: issue.id, reason }),
  );
export const reopen = (issue: Target) =>
  askText(`重新打开 ${issue.identifier}`, "原因", "重新打开", (reason) =>
    write("issue.reopen", { issue: issue.id, reason }),
  );

const pendingDelivery = async (issue: Target) =>
  (await read("issue.get", { issue: issue.id })).deliveries.find((d) => d.state === "pending");

async function withdrawDelivery(issue: Target) {
  await attempt(async () => {
    const delivery = await pendingDelivery(issue);
    if (delivery) await write("delivery.withdraw", { delivery: delivery.id });
  });
}

/* 交付与验收 */

export async function deliver(issue: Target) {
  await attempt(async () => {
    const { data, position } = await readWithPosition("issue.get", { issue: issue.id });
    const held = data.claim;
    const me = await read("member.me", {});
    if (held?.session.member.id !== me.id) throw new Error("只有领取者能交付");
    openDialog(
      <DeliverDialog
        detail={data}
        send={(input) => write("delivery.submit", { claim: held.id, readUpTo: position, ...input })}
      />,
    );
  });
}

function DeliverDialog({
  detail,
  send,
}: {
  detail: IssueDetail;
  send: (
    input: Pick<OperationInput<"delivery.submit">, "note" | "evidence" | "result">,
  ) => Promise<unknown>;
}) {
  return (
    <Dialog
      title={`交付 ${detail.identifier}`}
      submit="交付"
      onSubmit={(form) =>
        send({ note: textOf(form, "note"), evidence: linksOf(form), result: resultOf(form) })
      }
    >
      <textarea name="note" required data-focus rows={5} placeholder="做了什么，如何验证" />
      <Pairs name="link" add="添加链接" first="标题" second="https://" type="url" />
      <Pairs name="result" add="添加结果字段" first="字段" second="值" />
    </Dialog>
  );
}

export async function review(issue: Target) {
  await attempt(async () => {
    const delivery = await pendingDelivery(issue);
    if (!delivery) throw new Error("没有待验收的交付");
    openMenu({
      placeholder: `验收 ${issue.identifier}`,
      items: [
        { key: "accept", label: "通过", run: () => accept(issue, delivery.id) },
        { key: "reject", label: "退回", run: () => reject(issue, delivery.id) },
      ],
    });
  });
}

export const accept = (issue: Target, delivery: string) =>
  openDialog(
    <Dialog
      title={`通过 ${issue.identifier}`}
      submit="通过"
      onSubmit={(form) => {
        const note = textOf(form, "note");
        return write("review.accept", {
          delivery,
          result: resultOf(form),
          ...(note && { note }),
        });
      }}
    >
      <textarea name="note" data-focus rows={3} placeholder="说明（可不填）" />
      <Pairs name="result" add="补充结果字段" first="字段" second="值" />
    </Dialog>,
  );

export const reject = (issue: Target, delivery: string) =>
  askText(`退回 ${issue.identifier}`, "哪里不符，怎样算通过", "退回", (reason) =>
    write("review.reject", { delivery, reason }),
  );

/** 可增减的两栏输入。 */
function Pairs(props: { name: string; add: string; first: string; second: string; type?: string }) {
  const { name, add, first, second, type = "text" } = props;
  const [rows, setRows] = useState<number[]>([]);
  return (
    <>
      {rows.map((id) => (
        <div className="pair" key={id}>
          <input name={`${name}-key`} required aria-label={first} placeholder={first} />
          <input
            name={`${name}-value`}
            required
            type={type}
            aria-label={second}
            placeholder={second}
          />
          <IconButton label="移除" onClick={() => setRows(rows.filter((r) => r !== id))}>
            <Trash2 />
          </IconButton>
        </div>
      ))}
      <button
        type="button"
        className="quiet"
        onClick={() => setRows([...rows, (rows.at(-1) ?? 0) + 1])}
      >
        <Plus /> {add}
      </button>
    </>
  );
}
const pairsOf = (form: FormData, name: string) =>
  form
    .getAll(`${name}-key`)
    .map((key, i) => [String(key).trim(), String(form.getAll(`${name}-value`)[i]).trim()] as const);
const linksOf = (form: FormData): LinkItem[] =>
  pairsOf(form, "link").map(([title, url]) => ({ title, url }));
/** true、false 和数字按其类型写入，依赖条件比较时区分类型。 */
const resultOf = (form: FormData) =>
  Object.fromEntries(
    pairsOf(form, "result").map(([key, value]) => {
      if (value === "true" || value === "false") return [key, value === "true"];
      return [key, value !== "" && String(Number(value)) === value ? Number(value) : value];
    }),
  );

/* 属性 */

export const priorityItems = (
  current: Priority | undefined,
  run: (priority: Priority) => void,
): MenuItem[] =>
  (Object.keys(PRIORITIES) as Priority[]).map((priority) => ({
    key: priority,
    label: PRIORITIES[priority],
    icon: <PriorityIcon priority={priority} />,
    selected: priority === current,
    run: () => run(priority),
  }));

export const openPriorityMenu = (issue: Target, anchor?: Anchor) =>
  openMenu({
    anchor,
    placeholder: "设置优先级",
    items: priorityItems(issue.priority, (priority) => void update(issue, { priority })),
  });

export async function memberItems(
  current: string | null | undefined,
  run: (id: string | null) => void,
  empty = "无经办人",
): Promise<MenuItem[]> {
  const [me, members] = await Promise.all([read("member.me", {}), read("member.list", {})]);
  const ordered = members
    .filter((m) => !m.disabled || m.id === current)
    .toSorted((a, b) => Number(b.id === me.id) - Number(a.id === me.id));
  return [
    {
      key: "",
      label: empty,
      icon: <Avatar member={null} />,
      selected: current === null,
      run: () => run(null),
    },
    ...ordered.map((member) => ({
      key: member.id,
      words: member.handle,
      label: member.name,
      icon: <Avatar member={member} />,
      selected: member.id === current,
      run: () => run(member.id),
    })),
  ];
}

export async function openAssigneeMenu(issue: Target, anchor?: Anchor) {
  await attempt(async () => {
    const assign = (assignee: string | null) =>
      void attempt(() => write("issue.assign", { issue: issue.id, assignee }));
    openMenu({
      anchor,
      placeholder: "指派给",
      items: await memberItems(issue.assignee?.id ?? null, assign),
    });
  });
}

type LabelChange = { addLabels: string[] } | { removeLabels: string[] };

/** 任务和项目共用的标签菜单。 */
export async function openLabelMenu(
  current: LabelRef[],
  save: (change: LabelChange) => unknown,
  anchor?: Anchor,
) {
  await attempt(async () => {
    const chosen = new Set(current.map((l) => l.id));
    const labels = await read("label.list", {});
    openMenu({
      anchor,
      placeholder: "添加或移除标签",
      items: labels
        .filter((label) => !label.disabled || chosen.has(label.id))
        .map((label) => ({
          key: label.id,
          label: label.group ? `${label.group.name} / ${label.name}` : label.name,
          icon: <Dot color={labelColor(label)} />,
          selected: chosen.has(label.id),
          run: () =>
            void save(
              chosen.has(label.id) ? { removeLabels: [label.id] } : { addLabels: [label.id] },
            ),
        })),
    });
  });
}
export const openIssueLabelMenu = (issue: Target, anchor?: Anchor) =>
  openLabelMenu(issue.labels, (change) => update(issue, change), anchor);

export async function openMilestoneMenu(issue: Target, anchor?: Anchor) {
  await attempt(async () => {
    const { milestones } = await read("project.get", { project: issue.projectId });
    openMenu({
      anchor,
      placeholder: "里程碑",
      items: [{ id: null, name: "无里程碑" }, ...milestones].map(({ id, name }) => ({
        key: id ?? "",
        label: name,
        selected: id === (issue.milestone?.id ?? null),
        run: () => void update(issue, { milestone: id }),
      })),
    });
  });
}

/** 只列出未结束的周期，已在其中的除外。 */
export async function openCycleMenu(issue: Target, anchor?: Anchor) {
  await attempt(async () => {
    const { team } = await read("project.get", { project: issue.projectId });
    const cycles = team ? await read("cycle.list", { team: team.id }) : [];
    const current = issue.cycle?.id ?? null;
    openMenu({
      anchor,
      placeholder: "周期",
      items: [
        { key: "", label: "无周期", selected: !current, run: () => update(issue, { cycle: null }) },
        ...cycles
          .filter((c) => !c.closedAt || c.id === current)
          .map((c) => ({
            key: c.id,
            label: cycleName(c),
            icon: <CycleIcon cycle={c} />,
            selected: c.id === current,
            run: () => void update(issue, { cycle: c.id }),
          })),
      ],
    });
  });
}

export const openReviewModeMenu = (issue: IssueDetail, anchor?: Anchor) =>
  openMenu({
    anchor,
    placeholder: "验收方式",
    items: [
      {
        key: "default",
        label: "沿用项目",
        selected: issue.reviewMode.override === null,
        run: () => void update(issue, { reviewMode: null }),
      },
      ...(Object.keys(REVIEW_MODES) as ReviewMode[]).map((mode) => ({
        key: mode,
        label: REVIEW_MODES[mode],
        selected: issue.reviewMode.override === mode,
        run: () => void update(issue, { reviewMode: mode }),
      })),
    ],
  });

/* 查找与引用 */

export const searchIssues =
  (run: (issue: Issue) => void) =>
  async (value: string): Promise<MenuItem[]> => {
    const { items } = await read("issue.list", {
      filter: { field: "text", op: "matches", value },
      limit: 20,
    });
    return items.map((issue) => ({
      key: issue.id,
      label: `${issue.identifier} ${issue.title}`,
      icon: <PhaseIcon phase={issue.phase} />,
      run: () => run(issue),
    }));
  };

export const pickIssue = (
  placeholder: string,
  anchor: Anchor,
  run: (issue: Issue) => Promise<unknown>,
) =>
  openMenu({
    anchor,
    placeholder,
    items: [],
    search: searchIssues((issue) => void attempt(() => run(issue))),
  });

export async function copy(text: string, done = "已复制") {
  await attempt(async () => {
    await navigator.clipboard.writeText(text);
    toast(done);
  });
}

/** 平台不启动 Agent，由人把指令粘贴到自己的客户端。 */
export function openStartMenu(issue: Target, anchor?: Anchor) {
  const generic = `在 Signal 领取 ${issue.identifier} 并完成它。先读取任务详情和依赖，领取成功后再动手。
需要我拍板时在任务里提问。完成后提交交付，附上证据。`;
  openMenu({
    anchor,
    placeholder: "复制开工指令",
    items: [
      {
        key: "claude",
        label: `/signal:work ${issue.identifier}`,
        icon: <Bot />,
        hint: "Claude Code",
        run: () => void copy(`/signal:work ${issue.identifier}`),
      },
      {
        key: "text",
        label: "文字指令",
        icon: <Clipboard />,
        run: () => void copy(generic),
      },
    ],
  });
}

/* 更多 */

export function openMoreMenu(issue: IssueDetail, anchor?: Anchor) {
  const items: (MenuItem | false)[] = [
    {
      key: "copy-link",
      label: "复制链接",
      run: () => void copy(`${location.origin}/issue/${issue.identifier}`),
    },
    {
      key: "copy-id",
      label: "复制编号",
      run: () => void copy(issue.identifier),
    },
    issue.phase === "in_progress" && {
      key: "release",
      label: "结束领取",
      run: () => void endClaim(issue),
    },
    !isEnded(issue.phase) && { key: "cancel", label: "取消任务", run: () => cancel(issue) },
    isEnded(issue.phase) &&
      !issue.archivedAt && { key: "reopen", label: "重新打开", run: () => reopen(issue) },
    issue.archivedAt
      ? {
          key: "restore",
          label: "恢复",
          run: () => void attempt(() => write("issue.restore", { issue: issue.id })),
        }
      : {
          key: "archive",
          label: "归档",
          run: () => void attempt(() => write("issue.archive", { issue: issue.id })),
        },
  ];
  openMenu({ anchor, placeholder: "更多操作", items: items.filter((item) => item !== false) });
}

export { update as updateIssue };

/* 新建 */

export interface IssueDefaults {
  project?: string | undefined;
  parent?: string;
  status?: StatusRef;
  cycle?: string;
  draft?: Draft;
}

export async function createIssue(defaults: IssueDefaults = {}) {
  await attempt(async () => {
    const [projects, labels, members] = await Promise.all([
      read("project.list", {}),
      read("label.list", {}),
      read("member.list", {}),
    ]);
    if (!projects.length) return createProject();
    openDialog(
      <CreateIssue
        projects={projects}
        labels={labels.filter((l) => !l.disabled)}
        members={members.filter((m) => !m.disabled)}
        defaults={defaults}
      />,
    );
  });
}

function CreateIssue({
  projects,
  labels,
  members,
  defaults,
}: {
  projects: Project[];
  labels: Awaited<ReturnType<typeof read<"label.list">>>;
  members: Awaited<ReturnType<typeof read<"member.list">>>;
  defaults: IssueDefaults;
}) {
  const { draft } = defaults;
  // GraphQL 把草稿中没填的属性返回为 null。
  const fields = draft?.fields ?? {};
  const parent = defaults.parent ?? fields.parent ?? undefined;
  const wanted = draft?.projectId ?? defaults.project;
  const [projectId, setProject] = useState(
    projects.find((p) => p.id === wanted || p.key === wanted)?.id ?? projects[0]?.id ?? "",
  );
  const [chosen, setChosen] = useState<string[]>(fields.labels ?? []);
  const project = projects.find((p) => p.id === projectId);
  const statuses = project?.statuses.filter((s) => isOpen(s.phase));
  const team = project?.team?.id;
  const { data: cycles = [] } = useRead("cycle.list", { team: team ?? "" }, Boolean(team));
  const openCycles = team ? cycles.filter((c) => !c.closedAt) : [];
  const initial = isOpen(defaults.status?.phase ?? "done")
    ? defaults.status
    : (statuses?.find((s) => s.id === fields.status) ?? statuses?.find((s) => s.phase === "todo"));
  const contentOf = (form: FormData) => {
    const assignee = textOf(form, "assignee");
    const milestone = textOf(form, "milestone");
    const cycle = textOf(form, "cycle");
    return {
      acceptance: textOf(form, "acceptance"),
      status: textOf(form, "status"),
      priority: textOf(form, "priority") as Priority,
      labels: chosen,
      ...(assignee && { assignee }),
      ...(milestone && { milestone }),
      ...(cycle && { cycle }),
      ...(parent && { parent }),
    };
  };
  /** 关掉时写过的内容存为草稿。 */
  const keep = (form: FormData) => {
    const [title, body] = [textOf(form, "title"), textOf(form, "description")];
    const own = contentOf(form);
    if (!title && !body && !own.acceptance) return;
    void attempt(async () => {
      await saveDraft({
        ...(draft && { draft: draft.id }),
        kind: "issue",
        project: projectId,
        title,
        body,
        fields: own,
      });
      toast("已存为草稿");
    });
  };
  return (
    <Dialog
      onDismiss={keep}
      title={parent ? "新建子任务" : "新建任务"}
      submit="新建"
      onSubmit={async (form) => {
        const { issue } = await write("issue.create", {
          project: projectId,
          title: textOf(form, "title"),
          description: textOf(form, "description"),
          ...contentOf(form),
          ...(draft && { draft: draft.id }),
        });
        toast(`已新建 ${issue.identifier}`);
        if (!parent) navigate(`/issue/${issue.identifier}`);
      }}
    >
      <input
        name="title"
        className="title"
        required
        data-focus
        aria-label="标题"
        placeholder="标题"
        defaultValue={draft?.title}
      />
      <textarea
        name="description"
        rows={5}
        aria-label="描述"
        placeholder="描述"
        defaultValue={draft?.body}
      />
      <textarea
        name="acceptance"
        rows={3}
        aria-label="验收标准"
        placeholder="验收标准"
        defaultValue={fields.acceptance ?? ""}
      />
      <div className="properties-row">
        <select
          aria-label="项目"
          value={projectId}
          disabled={Boolean(parent)}
          onChange={(event) => setProject(event.target.value)}
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.key} {p.name}
            </option>
          ))}
        </select>
        <select key={projectId} name="status" aria-label="状态" defaultValue={initial?.id}>
          {statuses?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select name="priority" aria-label="优先级" defaultValue={fields.priority ?? "none"}>
          {(Object.keys(PRIORITIES) as Priority[]).map((p) => (
            <option key={p} value={p}>
              {PRIORITIES[p]}
            </option>
          ))}
        </select>
        <select name="assignee" aria-label="经办人" defaultValue={fields.assignee ?? ""}>
          <option value="">无经办人</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        {project && project.milestones.length > 0 && (
          <select
            key={`milestone ${projectId}`}
            name="milestone"
            aria-label="里程碑"
            defaultValue={fields.milestone ?? ""}
          >
            <option value="">无里程碑</option>
            {project.milestones.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        {openCycles.length > 0 && (
          <select
            key={`cycle ${team}`}
            name="cycle"
            aria-label="周期"
            defaultValue={defaults.cycle ?? fields.cycle ?? ""}
          >
            <option value="">无周期</option>
            {openCycles.map((c) => (
              <option key={c.id} value={c.id}>
                {cycleName(c)}
              </option>
            ))}
          </select>
        )}
      </div>
      {labels.length > 0 && (
        <div className="properties-row">
          {labels.map((label) => {
            const on = chosen.includes(label.id);
            return (
              <button
                key={label.id}
                type="button"
                className="chip"
                aria-pressed={on}
                onClick={() => {
                  // 单选组内换选。
                  const others = chosen.filter((id) => {
                    const other = labels.find((l) => l.id === id);
                    return !label.group?.exclusive || other?.group?.id !== label.group.id;
                  });
                  setChosen(on ? chosen.filter((id) => id !== label.id) : [...others, label.id]);
                }}
              >
                <Dot color={labelColor(label)} />
                {label.name}
              </button>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}

/** 从团队页新建的项目直接属于该团队。 */
export const createProject = (team?: TeamRef) =>
  openDialog(
    <Dialog
      title="新建项目"
      submit="新建"
      onSubmit={async (form) => {
        const { project } = await write("project.create", {
          key: textOf(form, "key").toUpperCase(),
          name: textOf(form, "name"),
          goal: textOf(form, "goal"),
          lead: "me",
          ...(team && { team: team.id }),
        });
        navigate(`/project/${project.key}`);
      }}
    >
      <div className="pair">
        <input name="name" required data-focus aria-label="名称" placeholder="名称" />
        <input
          name="key"
          required
          maxLength={10}
          pattern="[A-Za-z][A-Za-z0-9]*"
          aria-label="短码"
          placeholder="短码，如 WEB"
        />
      </div>
      <textarea name="goal" rows={3} aria-label="目标" placeholder="目标" />
    </Dialog>,
  );
