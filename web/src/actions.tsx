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
import { tr } from "./i18n.ts";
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
      placeholder: tr("改变状态", "Change status"),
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
    return toast(
      tr(
        `${issue.identifier} 已结束，请先移回待办`,
        `${issue.identifier} is closed. Move it back to Todo first`,
      ),
      true,
    );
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
  toast(
    tr(
      `${issue.identifier} 尚未领取，先移到进行中`,
      `${issue.identifier} has not been claimed. Move it to In Progress first`,
    ),
    true,
  );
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
      return askText(
        error.message,
        tr("仍要开工的理由", "Why start anyway"),
        tr("带阻塞开工", "Start while blocked"),
        (text) => claim(issue, text),
      );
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
    askText(
      tr("释放领取", "Release claim"),
      tr("做到哪里，下一步是什么", "What is done, and what comes next"),
      tr("释放", "Release"),
      (note) => write("claim.release", { claim: held.id, note }),
    );
  } else {
    askText(tr("收回领取", "Revoke claim"), tr("原因", "Reason"), tr("收回", "Revoke"), (reason) =>
      write("claim.revoke", { claim: held.id, reason }),
    );
  }
}

export const cancel = (issue: Target) =>
  askText(
    tr(`取消 ${issue.identifier}`, `Cancel ${issue.identifier}`),
    tr("原因", "Reason"),
    tr("取消任务", "Cancel issue"),
    (reason) => write("issue.cancel", { issue: issue.id, reason }),
  );
export const reopen = (issue: Target) =>
  askText(
    tr(`重新打开 ${issue.identifier}`, `Reopen ${issue.identifier}`),
    tr("原因", "Reason"),
    tr("重新打开", "Reopen"),
    (reason) => write("issue.reopen", { issue: issue.id, reason }),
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
    if (held?.session.member.id !== me.id)
      throw new Error(tr("只有领取者能交付", "Only the claimant can deliver"));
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
      title={tr(`交付 ${detail.identifier}`, `Deliver ${detail.identifier}`)}
      submit={tr("交付", "Deliver")}
      onSubmit={(form) =>
        send({ note: textOf(form, "note"), evidence: linksOf(form), result: resultOf(form) })
      }
    >
      <textarea
        name="note"
        required
        data-focus
        rows={5}
        placeholder={tr("做了什么，如何验证", "What was done, and how to verify it")}
      />
      <Pairs
        name="link"
        add={tr("添加链接", "Add link")}
        first={tr("标题", "Title")}
        second="https://"
        type="url"
      />
      <Pairs
        name="result"
        add={tr("添加结果字段", "Add result field")}
        first={tr("字段", "Field")}
        second={tr("值", "Value")}
      />
    </Dialog>
  );
}

export async function review(issue: Target) {
  await attempt(async () => {
    const delivery = await pendingDelivery(issue);
    if (!delivery) throw new Error(tr("没有待验收的交付", "No delivery is awaiting review"));
    openMenu({
      placeholder: tr(`验收 ${issue.identifier}`, `Review ${issue.identifier}`),
      items: [
        { key: "accept", label: tr("通过", "Accept"), run: () => accept(issue, delivery.id) },
        { key: "reject", label: tr("退回", "Reject"), run: () => reject(issue, delivery.id) },
      ],
    });
  });
}

export const accept = (issue: Target, delivery: string) =>
  openDialog(
    <Dialog
      title={tr(`通过 ${issue.identifier}`, `Accept ${issue.identifier}`)}
      submit={tr("通过", "Accept")}
      onSubmit={(form) => {
        const note = textOf(form, "note");
        return write("review.accept", {
          delivery,
          result: resultOf(form),
          ...(note && { note }),
        });
      }}
    >
      <textarea
        name="note"
        data-focus
        rows={3}
        placeholder={tr("说明（可不填）", "Note (optional)")}
      />
      <Pairs
        name="result"
        add={tr("补充结果字段", "Add result field")}
        first={tr("字段", "Field")}
        second={tr("值", "Value")}
      />
    </Dialog>,
  );

export const reject = (issue: Target, delivery: string) =>
  askText(
    tr(`退回 ${issue.identifier}`, `Reject ${issue.identifier}`),
    tr("哪里不符，怎样算通过", "What falls short, and what would pass"),
    tr("退回", "Reject"),
    (reason) => write("review.reject", { delivery, reason }),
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
          <IconButton
            label={tr("移除", "Remove")}
            onClick={() => setRows(rows.filter((r) => r !== id))}
          >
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
    placeholder: tr("设置优先级", "Set priority"),
    items: priorityItems(issue.priority, (priority) => void update(issue, { priority })),
  });

export async function memberItems(
  current: string | null | undefined,
  run: (id: string | null) => void,
  empty = tr("无经办人", "No assignee"),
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
      placeholder: tr("指派给", "Assign to"),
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
      placeholder: tr("添加或移除标签", "Add or remove labels"),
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
      placeholder: tr("里程碑", "Milestone"),
      items: [{ id: null, name: tr("无里程碑", "No milestone") }, ...milestones].map(
        ({ id, name }) => ({
          key: id ?? "",
          label: name,
          selected: id === (issue.milestone?.id ?? null),
          run: () => void update(issue, { milestone: id }),
        }),
      ),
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
      placeholder: tr("周期", "Cycle"),
      items: [
        {
          key: "",
          label: tr("无周期", "No cycle"),
          selected: !current,
          run: () => update(issue, { cycle: null }),
        },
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
    placeholder: tr("验收方式", "Review mode"),
    items: [
      {
        key: "default",
        label: tr("沿用项目", "Project default"),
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

export async function copy(text: string, done = tr("已复制", "Copied")) {
  await attempt(async () => {
    await navigator.clipboard.writeText(text);
    toast(done);
  });
}

/** 平台不启动 Agent，由人把指令粘贴到自己的客户端。 */
export function openStartMenu(issue: Target, anchor?: Anchor) {
  const generic = tr(
    `在 Signal 领取 ${issue.identifier} 并完成它。先读取任务详情和依赖，领取成功后再动手。
需要我拍板时在任务里提问。完成后提交交付，附上证据。`,
    `Claim ${issue.identifier} in Signal and complete it. Read the issue and its dependencies first, and start only after the claim succeeds.
If you need a decision from me, ask a question on the issue. When you are done, submit a delivery with evidence.`,
  );
  openMenu({
    anchor,
    placeholder: tr("复制开工指令", "Copy start instructions"),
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
        label: tr("文字指令", "Plain text"),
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
      label: tr("复制链接", "Copy link"),
      run: () => void copy(`${location.origin}/issue/${issue.identifier}`),
    },
    {
      key: "copy-id",
      label: tr("复制编号", "Copy ID"),
      run: () => void copy(issue.identifier),
    },
    issue.phase === "in_progress" && {
      key: "release",
      label: tr("结束领取", "End claim"),
      run: () => void endClaim(issue),
    },
    !isEnded(issue.phase) && {
      key: "cancel",
      label: tr("取消任务", "Cancel issue"),
      run: () => cancel(issue),
    },
    isEnded(issue.phase) &&
      !issue.archivedAt && {
        key: "reopen",
        label: tr("重新打开", "Reopen"),
        run: () => reopen(issue),
      },
    issue.archivedAt
      ? {
          key: "restore",
          label: tr("恢复", "Restore"),
          run: () => void attempt(() => write("issue.restore", { issue: issue.id })),
        }
      : {
          key: "archive",
          label: tr("归档", "Archive"),
          run: () => void attempt(() => write("issue.archive", { issue: issue.id })),
        },
  ];
  openMenu({
    anchor,
    placeholder: tr("更多操作", "More actions"),
    items: items.filter((item) => item !== false),
  });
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
      toast(tr("已存为草稿", "Saved as draft"));
    });
  };
  return (
    <Dialog
      onDismiss={keep}
      title={parent ? tr("新建子任务", "New sub-issue") : tr("新建任务", "New issue")}
      submit={tr("新建", "Create")}
      onSubmit={async (form) => {
        const { issue } = await write("issue.create", {
          project: projectId,
          title: textOf(form, "title"),
          description: textOf(form, "description"),
          ...contentOf(form),
          ...(draft && { draft: draft.id }),
        });
        toast(tr(`已新建 ${issue.identifier}`, `Created ${issue.identifier}`));
        if (!parent) navigate(`/issue/${issue.identifier}`);
      }}
    >
      <input
        name="title"
        className="title"
        required
        data-focus
        aria-label={tr("标题", "Title")}
        placeholder={tr("标题", "Title")}
        defaultValue={draft?.title}
      />
      <textarea
        name="description"
        rows={5}
        aria-label={tr("描述", "Description")}
        placeholder={tr("描述", "Description")}
        defaultValue={draft?.body}
      />
      <textarea
        name="acceptance"
        rows={3}
        aria-label={tr("验收标准", "Acceptance criteria")}
        placeholder={tr("验收标准", "Acceptance criteria")}
        defaultValue={fields.acceptance ?? ""}
      />
      <div className="properties-row">
        <select
          aria-label={tr("项目", "Project")}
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
        <select
          key={projectId}
          name="status"
          aria-label={tr("状态", "Status")}
          defaultValue={initial?.id}
        >
          {statuses?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          name="priority"
          aria-label={tr("优先级", "Priority")}
          defaultValue={fields.priority ?? "none"}
        >
          {(Object.keys(PRIORITIES) as Priority[]).map((p) => (
            <option key={p} value={p}>
              {PRIORITIES[p]}
            </option>
          ))}
        </select>
        <select
          name="assignee"
          aria-label={tr("经办人", "Assignee")}
          defaultValue={fields.assignee ?? ""}
        >
          <option value="">{tr("无经办人", "No assignee")}</option>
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
            aria-label={tr("里程碑", "Milestone")}
            defaultValue={fields.milestone ?? ""}
          >
            <option value="">{tr("无里程碑", "No milestone")}</option>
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
            aria-label={tr("周期", "Cycle")}
            defaultValue={defaults.cycle ?? fields.cycle ?? ""}
          >
            <option value="">{tr("无周期", "No cycle")}</option>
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
      title={tr("新建项目", "New project")}
      submit={tr("新建", "Create")}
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
        <input
          name="name"
          required
          data-focus
          aria-label={tr("名称", "Name")}
          placeholder={tr("名称", "Name")}
        />
        <input
          name="key"
          required
          maxLength={10}
          pattern="[A-Za-z][A-Za-z0-9]*"
          aria-label={tr("短码", "Identifier")}
          placeholder={tr("短码，如 WEB", "Identifier, e.g. WEB")}
        />
      </div>
      <textarea
        name="goal"
        rows={3}
        aria-label={tr("目标", "Goal")}
        placeholder={tr("目标", "Goal")}
      />
    </Dialog>,
  );
