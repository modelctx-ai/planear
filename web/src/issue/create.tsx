import { useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type {
  Draft,
  IssueTemplate,
  Phase,
  Priority,
  Project,
  StatusRef,
} from "../../../src/contract/index.ts";
import { LabelChips } from "../common/choices.tsx";
import { MarkdownField } from "../common/field.tsx";
import { read, saveDraft, useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName, PRIORITIES } from "../lib/names.ts";
import { createProject } from "../project/create.tsx";
import { DateInput } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { attempt, openDialog, toast } from "../ui/overlay.tsx";
import { isOpen } from "./change.ts";
import type { Content } from "./content-fields.tsx";

export interface IssueDefaults {
  project?: string | undefined;
  parent?: string;
  status?: StatusRef;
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

export async function createIssue(defaults: IssueDefaults = {}) {
  await attempt(async () => {
    const [projects, labels, members, templates] = await Promise.all([
      read("project.list", {}),
      read("label.list", {}),
      read("member.list", {}),
      read("template.list", {}),
    ]);
    if (!projects.length) return createProject();
    openDialog(
      <CreateIssue
        projects={projects}
        labels={labels.filter((l) => !l.disabled)}
        members={members.filter((m) => !m.disabled)}
        templates={templates}
        defaults={defaults}
      />,
    );
  });
}

function CreateIssue({
  projects,
  labels,
  members,
  templates,
  defaults,
}: {
  projects: Project[];
  labels: Awaited<ReturnType<typeof read<"label.list">>>;
  members: Awaited<ReturnType<typeof read<"member.list">>>;
  templates: IssueTemplate[];
  defaults: IssueDefaults;
}) {
  const { draft, template } = defaults;
  const content = template ?? defaults.content;
  // GraphQL 把草稿中没填的属性返回为 null。
  const fields = draft?.fields ?? {};
  const parent = defaults.parent ?? fields.parent ?? undefined;
  const wanted = draft?.projectId ?? defaults.project;
  const [projectId, setProject] = useState(
    projects.find((p) => p.id === wanted || p.key === wanted)?.id ?? projects[0]?.id ?? "",
  );
  const [chosen, setChosen] = useState<string[]>(
    fields.labels ?? defaults.labels ?? content?.labels?.map((l) => l.id) ?? [],
  );
  const project = projects.find((p) => p.id === projectId);
  const usable = templates.filter((t) => !t.project || t.project.id === projectId);
  /** 模板中填了的才覆盖，已写的内容不清空。 */
  const apply = (form: HTMLFormElement, id: string) => {
    const chosenTemplate = usable.find((t) => t.id === id);
    if (!chosenTemplate) return;
    const { title, description, acceptance, priority, assignee } = chosenTemplate;
    const values = { title, description, acceptance, priority, assignee: assignee?.id };
    for (const [name, value] of Object.entries(values)) {
      const field = form.elements.namedItem(name);
      if (value && field && "value" in field) field.value = value;
    }
    if (chosenTemplate.labels.length) setChosen(chosenTemplate.labels.map((l) => l.id));
  };
  const statuses = project?.statuses.filter((s) => isOpen(s.phase));
  const team = project?.team?.id;
  const { data: cycles = [] } = useRead("cycle.list", { team: team ?? "" }, Boolean(team));
  const openCycles = team ? cycles.filter((c) => !c.closedAt) : [];
  const initial = isOpen(defaults.status?.phase ?? "done")
    ? defaults.status
    : (statuses?.find((s) => s.id === fields.status) ??
      statuses?.find((s) => s.phase === (defaults.phase ?? "todo")));
  const contentOf = (form: FormData) => {
    const assignee = textOf(form, "assignee");
    const milestone = textOf(form, "milestone");
    const cycle = textOf(form, "cycle");
    const dueDate = textOf(form, "dueDate");
    return {
      acceptance: textOf(form, "acceptance"),
      status: textOf(form, "status"),
      priority: textOf(form, "priority") as Priority,
      labels: chosen,
      ...(assignee && { assignee }),
      ...(milestone && { milestone }),
      ...(cycle && { cycle }),
      ...(dueDate && { dueDate }),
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
        defaultValue={draft?.title ?? content?.title}
      />
      <MarkdownField
        name="description"
        rows={5}
        aria-label={tr("描述", "Description")}
        placeholder={tr("描述", "Description")}
        defaultValue={draft?.body ?? content?.description}
      />
      <MarkdownField
        name="acceptance"
        rows={3}
        aria-label={tr("验收标准", "Acceptance criteria")}
        placeholder={tr("验收标准", "Acceptance criteria")}
        defaultValue={fields.acceptance ?? content?.acceptance ?? ""}
      />
      <div className="properties-row">
        {usable.length > 0 && (
          <select
            aria-label={tr("模板", "Template")}
            defaultValue={template?.id ?? ""}
            onChange={(event) => {
              const { form, value } = event.target;
              if (form) apply(form, value);
            }}
          >
            <option value="">{tr("不用模板", "No template")}</option>
            {usable.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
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
          defaultValue={fields.priority ?? defaults.priority ?? content?.priority ?? "none"}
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
          defaultValue={fields.assignee ?? defaults.assignee ?? content?.assignee?.id ?? ""}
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
            defaultValue={fields.milestone ?? defaults.milestone ?? ""}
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
        <DateInput
          name="dueDate"
          label={tr("截止日期", "Due date")}
          empty={tr("截止日期", "Due date")}
          defaultValue={fields.dueDate ?? ""}
        />
      </div>
      <LabelChips labels={labels} chosen={chosen} onChange={setChosen} />
    </Dialog>
  );
}
