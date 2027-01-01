import {
  Calendar,
  ChevronRight,
  Ellipsis,
  LayoutTemplate,
  ListTree,
  Maximize2,
  Milestone,
  Minimize2,
  RefreshCw,
  Tag,
  Triangle,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type {
  Draft,
  Filter,
  Issue,
  IssueRef,
  IssueTemplate,
  LabelRef,
  Member,
  Phase,
  Priority,
  Project,
  StatusRef,
} from "../../../src/contract/index.ts";
import { labelMenu, memberItems, priorityItems } from "../common/choices.tsx";
import { dateMenu } from "../common/dates.tsx";
import { MarkdownField } from "../common/field.tsx";
import { AttachButton } from "../common/uploads.tsx";
import { read, saveDraft, useRead, write } from "../lib/api.ts";
import { shortDate } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName, PRIORITIES } from "../lib/names.ts";
import { issuePath } from "../lib/paths.ts";
import { isOpen } from "../lib/phase.ts";
import { createProject } from "../project/create.tsx";
import { Avatar, Dot, labelColor } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { PhaseIcon, PriorityIcon } from "../ui/icons.tsx";
import { keyText } from "../ui/keys.ts";
import { ObjectIcon } from "../ui/object-icon.tsx";
import {
  type Anchor,
  attempt,
  type Menu,
  type MenuItem,
  openDialog,
  showMenu,
  toast,
} from "../ui/overlay.tsx";
import type { Content } from "./content-fields.tsx";
import { chooseEstimate, pointsName, useEstimated } from "./estimate.tsx";
import { issueMenu } from "./pick.tsx";
import { chooseCycle, chooseMilestone } from "./property-menus.tsx";
import { copyPrompt } from "./start.tsx";

export interface IssueDefaults {
  project?: string | undefined;
  parent?: string;
  status?: Pick<StatusRef, "id" | "phase">;
  phase?: Phase;
  priority?: Priority;
  assignee?: string;
  labels?: string[];
  milestone?: string;
  cycle?: string;
  draft?: Draft;
  template?: IssueTemplate;
  /** 照着现有任务填好内容。 */
  content?: Content;
}

/** 当前列表的条件，新建时照着预填，建好的任务就在这个列表里。 */
let page: IssueDefaults = {};
export function useCreateDefaults(filter: Filter) {
  useEffect(() => {
    page = defaultsOf(filter);
    return () => {
      page = {};
    };
  });
}
function defaultsOf(filter: Filter): IssueDefaults {
  if ("all" in filter) return Object.assign({}, ...filter.all.map(defaultsOf));
  if (!("values" in filter) || filter.values.length !== 1) return {};
  const { field, op, values } = filter;
  const [value] = values as [string];
  if (field === "label" && op !== "none") return { labels: [value] };
  if (op !== "in") return {};
  if (field === "phase") return isOpen(value as Phase) ? { phase: value as Phase } : {};
  if (field === "priority") return { priority: value as Priority };
  if (field === "project" || field === "assignee" || field === "milestone" || field === "cycle")
    return { [field]: value };
  return {};
}

const LAST = "signal.project";

export async function createIssue(own: IssueDefaults = {}, full = false) {
  await attempt(async () => {
    const settled = own.parent || own.draft || own.template || own.content;
    const defaults = settled ? own : { ...page, ...own, project: own.project ?? page.project };
    const { draft, template } = defaults;
    const content: Content | undefined = template ?? defaults.content;
    // GraphQL 把草稿中没填的属性返回为 null。
    const saved = draft?.fields ?? {};
    const [projects, labels, members, me] = await Promise.all([
      read("project.list", {}),
      read("label.list", {}),
      read("member.list", {}),
      read("member.me", {}),
    ]);
    const parentKey = defaults.parent ?? saved.parent;
    const parent = parentKey ? await read("issue.get", { issue: parentKey }) : null;
    const wanted = [
      parent?.projectId,
      draft?.projectId,
      defaults.project,
      localStorage.getItem(LAST),
    ];
    const project =
      wanted
        .filter(Boolean)
        .map((key) => projects.find((p) => p.id === key || p.key === key))
        .find(Boolean) ?? projects[0];
    if (!project) return createProject();
    const assignee = saved.assignee ?? defaults.assignee ?? content?.assignee?.id;
    const chosen = saved.labels ?? defaults.labels ?? content?.labels?.map((l) => l.id) ?? [];
    const milestone = saved.milestone ?? defaults.milestone;
    const status = saved.status ?? defaults.status?.id;
    openDialog(
      <CreateIssue
        projects={projects}
        content={{
          title: draft?.title ?? content?.title ?? "",
          description: draft?.body ?? content?.description ?? "",
          acceptance: saved.acceptance ?? content?.acceptance ?? "",
        }}
        initial={{
          project,
          parent,
          status: openStatus(project, defaults.phase, status),
          priority: saved.priority ?? defaults.priority ?? content?.priority ?? "none",
          assignee:
            members.find((m) =>
              assignee === "me" ? m.id === me.id : [m.id, `@${m.handle}`].includes(assignee ?? ""),
            ) ?? null,
          labels: labels.filter((l) => !l.disabled && chosen.includes(l.id)),
          estimate: saved.estimate ?? content?.estimate ?? null,
          dueDate: saved.dueDate ?? null,
          milestone: project.milestones.some((m) => m.id === milestone) ? milestone : undefined,
          cycle: saved.cycle ?? defaults.cycle,
        }}
        draft={draft?.id}
        startFull={full}
      />,
    );
  });
}

/** 该项目中可以直接新建到的状态。 */
function openStatus({ statuses }: Project, phase: Phase = "todo", id?: string): StatusRef {
  const open = statuses.filter((status) => isOpen(status.phase));
  return (open.find((status) => status.id === id) ??
    open.find((status) => status.phase === phase) ??
    open[0]) as StatusRef;
}

interface Fields {
  project: Project;
  parent: IssueRef | null;
  status: StatusRef;
  priority: Priority;
  assignee: Pick<Member, "id" | "name" | "handle" | "kind"> | null;
  labels: LabelRef[];
  estimate: number | null;
  dueDate: string | null;
  milestone: string | undefined;
  cycle: string | undefined;
}

function CreateIssue({
  projects,
  initial,
  content,
  draft,
  startFull,
}: {
  projects: Project[];
  initial: Fields;
  content: { title: string; description: string; acceptance: string };
  draft: string | undefined;
  startFull: boolean;
}) {
  const [fields, setFields] = useState(initial);
  const patch = (next: Partial<Fields>) => setFields((now) => ({ ...now, ...next }));
  const {
    project,
    parent,
    status,
    priority,
    assignee,
    labels,
    estimate,
    dueDate,
    milestone,
    cycle,
  } = fields;
  const [titled, setTitled] = useState(Boolean(content.title.trim()));
  const [criteria, setCriteria] = useState(content.acceptance);
  const [writing, setWriting] = useState(Boolean(content.acceptance));
  const [full, setFull] = useState(startFull);
  const [another, setAnother] = useState(false);
  const from = useRef(draft);
  const title = useRef<HTMLInputElement>(null);
  const description = useRef<HTMLTextAreaElement>(null);
  const properties = useRef<HTMLDivElement>(null);

  const team = project.team?.id;
  const estimated = useEstimated().has(project.id);
  const { data: cycles = [] } = useRead("cycle.list", { team: team ?? "" }, Boolean(team));
  const { data: templates = [] } = useRead("template.list", { project: project.id });
  const chosenCycle = cycles.find((c) => c.id === cycle);

  /** 换项目后，属于原项目或原团队的属性不再适用。 */
  const moveTo = (next: Project) =>
    patch({
      project: next,
      status: openStatus(next, status.phase),
      milestone: undefined,
      ...(next.team?.id !== team && { cycle: undefined }),
    });
  /** 模板中填了的才覆盖，已写的内容不清空。 */
  const apply = async (template: IssueTemplate) => {
    if (template.title && title.current) title.current.value = template.title;
    if (template.description && description.current)
      description.current.value = template.description;
    if (template.title) setTitled(true);
    if (template.acceptance) {
      setCriteria(template.acceptance);
      setWriting(true);
    }
    patch({
      ...(template.priority && { priority: template.priority }),
      ...(template.assignee && { assignee: template.assignee }),
      ...(template.labels.length && { labels: template.labels }),
    });
  };

  const menus = {
    project: (): Menu => ({
      placeholder: tr("项目", "Project"),
      items: projects.map((p) => ({
        key: p.id,
        label: p.name,
        words: p.key,
        icon: <ObjectIcon kind="project" of={p} />,
        hint: p.key,
        selected: p.id === project.id,
        run: () => p.id !== project.id && moveTo(p),
      })),
    }),
    status: (): Menu => ({
      placeholder: tr("状态", "Status"),
      hint: keyText("alt+s"),
      items: project.statuses
        .filter((s) => isOpen(s.phase))
        .map((s, index) => ({
          key: s.id,
          label: s.name,
          icon: <PhaseIcon phase={s.phase} />,
          digit: index + 1,
          selected: s.id === status.id,
          run: () => patch({ status: s }),
        })),
    }),
    priority: (): Menu => ({
      placeholder: tr("优先级", "Priority"),
      hint: keyText("alt+p"),
      items: priorityItems(priority, (next) => patch({ priority: next })),
    }),
    assignee: async (): Promise<Menu> => {
      const members = await read("member.list", {});
      return {
        placeholder: tr("指派给", "Assign to"),
        hint: keyText("alt+a"),
        items: await memberItems(assignee?.id ?? null, (id) =>
          patch({ assignee: members.find((m) => m.id === id) ?? null }),
        ),
      };
    },
    labels: () =>
      labelMenu(
        labels,
        async (change) => {
          const all = await read("label.list", {});
          const added = "addLabels" in change ? change.addLabels : [];
          const dropped = "removeLabels" in change ? change.removeLabels : [];
          setFields((now) => ({ ...now, labels: relabel(now.labels, all, added, dropped) }));
        },
        keyText("alt+l"),
      ),
    due: () =>
      dateMenu(
        tr("截止日期", "Due date"),
        dueDate,
        (day) => patch({ dueDate: day }),
        keyText("alt+shift+d"),
      ),
    estimate: () => ({
      ...chooseEstimate(estimate, (points) => patch({ estimate: points })),
      hint: keyText("alt+shift+e"),
    }),
    milestone: async () => ({
      ...(await chooseMilestone(project.id, milestone ?? null, (id) =>
        patch({ milestone: id ?? undefined }),
      )),
      hint: undefined,
    }),
    cycle: async () => ({
      ...(await chooseCycle(project.id, cycle ?? null, (id) => patch({ cycle: id ?? undefined }))),
      hint: undefined,
    }),
    parent: () =>
      issueMenu(
        tr("设父任务", "Set parent issue"),
        async (issue: Issue) => {
          const home = projects.find((p) => p.id === issue.projectId);
          if (home && home.id !== project.id) moveTo(home);
          patch({ parent: issue });
        },
        parent
          ? {
              none: {
                label: tr("无父任务", "No parent issue"),
                run: () => patch({ parent: null }),
              },
            }
          : {},
      ),
    template: (): Menu => ({
      placeholder: tr("模板", "Template"),
      items: templates.map((template) => ({
        key: template.id,
        label: template.name,
        icon: <LayoutTemplate />,
        run: () => void apply(template),
      })),
    }),
  };
  type Property = keyof typeof menus;
  const open = (of: Property, anchor?: Anchor) => void showMenu(menus[of](), anchor);
  const byKey = (of: Property) => () =>
    open(of, properties.current?.querySelector(`[data-property="${of}"]`) ?? properties.current);

  /** 没有值的属性收在「⋯」里，选过后排到外面。 */
  const rest: [Property, string, ReactNode, unknown][] = [
    ["due", tr("截止日期", "Due date"), <Calendar key="due" />, dueDate],
    ["estimate", tr("预估", "Estimate"), <Triangle key="estimate" />, !estimated || estimate],
    ["cycle", tr("周期", "Cycle"), <RefreshCw key="cycle" />, !team || cycle],
    [
      "milestone",
      tr("里程碑", "Milestone"),
      <Milestone key="milestone" />,
      !project.milestones.length || milestone,
    ],
    ["parent", tr("父任务", "Parent issue"), <ListTree key="parent" />, parent],
    ["template", tr("模板", "Template"), <LayoutTemplate key="template" />, !templates.length],
  ];
  const more: MenuItem[] = rest
    .filter(([, , , settled]) => !settled)
    .map(([key, label, icon]) => ({ key, label, icon, menu: menus[key] }));

  const values = () => ({
    acceptance: criteria.trim(),
    status: status.id,
    priority,
    labels: labels.map((label) => label.id),
    ...(assignee && { assignee: assignee.id }),
    ...(milestone && { milestone }),
    ...(cycle && { cycle }),
    ...(estimated && estimate && { estimate }),
    ...(dueDate && { dueDate }),
    ...(parent && { parent: parent.id }),
  });
  /** 关掉时写过的内容存为草稿。 */
  const keep = (form: FormData) => {
    const [name, body] = [textOf(form, "title"), textOf(form, "description")];
    if (!name && !body && !criteria.trim()) return;
    void attempt(async () => {
      const id = await saveDraft({
        ...(from.current && { draft: from.current }),
        kind: "issue",
        project: project.id,
        title: name,
        body,
        fields: values(),
      });
      toast(tr("已存为草稿", "Saved as draft"), false, {
        label: tr("打开", "Open"),
        run: () =>
          void attempt(async () => {
            const saved = (await read("draft.list", {})).find((own) => own.id === id);
            if (saved) await createIssue({ draft: saved });
          }),
      });
    });
  };
  const send = async (form: FormData, openIt: boolean) => {
    const { issue } = await write("issue.create", {
      project: project.id,
      title: textOf(form, "title"),
      description: textOf(form, "description"),
      ...values(),
      ...(from.current && { draft: from.current }),
    });
    localStorage.setItem(LAST, project.id);
    if (openIt) return navigate(issuePath(issue));
    toast(
      tr(`已新建 ${issue.identifier}`, `Created ${issue.identifier}`),
      false,
      { label: tr("打开", "Open"), run: () => navigate(issuePath(issue)) },
      ...(issue.phase === "todo"
        ? [{ label: tr("复制开工指令", "Copy prompt"), run: () => copyPrompt(issue) }]
        : []),
    );
    if (!another) return;
    from.current = undefined;
    if (title.current) title.current.value = "";
    if (description.current) description.current.value = "";
    setCriteria("");
    setWriting(false);
    setTitled(false);
    title.current?.focus();
    return false;
  };

  const chip = (of: Property, name: string, icon: ReactNode, value?: string) => (
    <button
      type="button"
      className={value ? "chip" : "chip unset"}
      data-property={of}
      aria-label={value ? tr(`${name}：${value}`, `${name}: ${value}`) : name}
      onClick={(event) => open(of, event.currentTarget)}
    >
      {icon}
      {value ?? name}
    </button>
  );
  return (
    <Dialog
      className={full ? "compose full" : "compose"}
      onDismiss={keep}
      title={parent ? tr("新建子任务", "New sub-issue") : tr("新建任务", "New issue")}
      heading={
        <>
          <button
            type="button"
            className="chip"
            data-property="project"
            aria-label={tr(`项目：${project.name}`, `Project: ${project.name}`)}
            disabled={Boolean(parent)}
            onClick={(event) => open("project", event.currentTarget)}
          >
            <ObjectIcon kind="project" of={project} />
            {project.name}
          </button>
          <ChevronRight className="muted" />
          {parent && (
            <>
              <button
                type="button"
                className="chip"
                data-property="parent"
                title={parent.title}
                onClick={(event) => open("parent", event.currentTarget)}
              >
                {parent.identifier}
              </button>
              <ChevronRight className="muted" />
            </>
          )}
        </>
      }
      tools={
        <IconButton
          label={full ? tr("还原", "Restore size") : tr("全屏", "Full screen")}
          onClick={() => setFull(!full)}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </IconButton>
      }
      extra={
        <>
          <AttachButton field={() => description.current} />
          <span className="grow" />
          <label className="check">
            <input
              type="checkbox"
              role="switch"
              aria-checked={another}
              checked={another}
              onChange={(event) => setAnother(event.target.checked)}
            />
            {tr("继续新建", "Create another")}
          </label>
        </>
      }
      submit={tr("新建任务", "Create issue")}
      ready={titled}
      onSubmit={send}
      keys={{
        "alt+s": byKey("status"),
        "alt+p": byKey("priority"),
        "alt+a": byKey("assignee"),
        "alt+l": byKey("labels"),
        "alt+shift+d": byKey("due"),
        "alt+shift+p": byKey("project"),
        "alt+shift+e": () => estimated && byKey("estimate")(),
      }}
    >
      <div className="paper">
        <input
          ref={title}
          name="title"
          className="title"
          required
          data-focus
          autoComplete="off"
          aria-label={tr("标题", "Title")}
          placeholder={tr("标题", "Title")}
          defaultValue={content.title}
          onChange={(event) => setTitled(Boolean(event.target.value.trim()))}
          onKeyDown={(event) => {
            const plain = !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing;
            if (event.key !== "Enter" || !plain) return;
            event.preventDefault();
            description.current?.focus();
          }}
        />
        <MarkdownField
          ref={description}
          name="description"
          rows={3}
          aria-label={tr("描述", "Description")}
          placeholder={tr("描述", "Description")}
          defaultValue={content.description}
        />
        {writing ? (
          <MarkdownField
            name="acceptance"
            rows={2}
            autoFocus={!criteria}
            aria-label={tr("验收标准", "Acceptance criteria")}
            placeholder={tr("验收标准", "Acceptance criteria")}
            value={criteria}
            onChange={(event) => setCriteria(event.target.value)}
          />
        ) : (
          <button type="button" className="bare muted" onClick={() => setWriting(true)}>
            {tr("验收标准", "Acceptance criteria")}
          </button>
        )}
      </div>
      <div className="properties-row" ref={properties}>
        {chip("status", tr("状态", "Status"), <PhaseIcon phase={status.phase} />, status.name)}
        {chip(
          "priority",
          tr("优先级", "Priority"),
          <PriorityIcon priority={priority} />,
          priority === "none" ? undefined : PRIORITIES[priority],
        )}
        {chip("assignee", tr("经办人", "Assignee"), <Avatar member={assignee} />, assignee?.name)}
        {chip(
          "labels",
          tr("标签", "Labels"),
          labels.length ? (
            labels.map((label) => <Dot key={label.id} color={labelColor(label)} />)
          ) : (
            <Tag />
          ),
          labels.map((label) => label.name).join(tr("、", ", ")) || undefined,
        )}
        {dueDate &&
          chip(
            "due",
            tr("截止日期", "Due date"),
            <Calendar />,
            shortDate(new Date(`${dueDate}T00:00:00`)),
          )}
        {estimated &&
          estimate &&
          chip("estimate", tr("预估", "Estimate"), <Triangle />, pointsName(estimate))}
        {chosenCycle && chip("cycle", tr("周期", "Cycle"), <RefreshCw />, cycleName(chosenCycle))}
        {milestone &&
          chip(
            "milestone",
            tr("里程碑", "Milestone"),
            <Milestone />,
            project.milestones.find((m) => m.id === milestone)?.name,
          )}
        {more.length > 0 && (
          <IconButton
            label={tr("更多属性", "More properties")}
            onClick={(event) =>
              void showMenu(
                { placeholder: tr("更多属性", "More properties"), plain: true, items: more },
                event.currentTarget,
              )
            }
          >
            <Ellipsis />
          </IconButton>
        )}
      </div>
    </Dialog>
  );
}

/** 单选组内换选时，去掉同组的其他标签。 */
export function relabel(
  now: LabelRef[],
  all: Awaited<ReturnType<typeof read<"label.list">>>,
  added: string[],
  dropped: string[],
): LabelRef[] {
  const fresh = all.filter((label) => added.includes(label.id));
  const groups = fresh.flatMap((label) => (label.group?.exclusive ? label.group.id : []));
  const groupOf = (id: string) => all.find((label) => label.id === id)?.group?.id ?? "";
  const kept = now.filter(
    ({ id }) => !dropped.includes(id) && !added.includes(id) && !groups.includes(groupOf(id)),
  );
  return [...kept, ...fresh];
}
