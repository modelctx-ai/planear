import { LayoutTemplate } from "lucide-react";
import { useState } from "react";
import type { IssueTemplate, Label, Priority, Project } from "../../../src/contract/index.ts";
import { LabelChips } from "../common/choices.tsx";
import { uploads } from "../common/uploads.tsx";
import { read, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { PRIORITIES } from "../lib/names.ts";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { type Anchor, attempt, openDialog, openMenu, toast } from "../ui/overlay.tsx";
import { createIssue } from "./create.tsx";

type Initial = Partial<
  Pick<
    IssueTemplate,
    "name" | "title" | "description" | "acceptance" | "priority" | "labels" | "assignee"
  >
> & { project?: { id: string } | null };

/** 新建模板，或修改已有的。initial 可以来自现成的任务。 */
export async function editTemplate(initial: Initial = {}, existing?: IssueTemplate) {
  await attempt(async () => {
    const [projects, labels, members] = await Promise.all([
      read("project.list", {}),
      read("label.list", {}),
      read("member.list", {}),
    ]);
    const active = members.filter((m) => !m.disabled || m.id === initial.assignee?.id);
    openDialog(
      <TemplateDialog
        initial={existing ?? initial}
        existing={existing}
        projects={projects}
        labels={labels.filter(
          (l) => !l.disabled || (existing ?? initial).labels?.some((own) => own.id === l.id),
        )}
        members={active}
      />,
    );
  });
}

function TemplateDialog({
  initial,
  existing,
  projects,
  labels,
  members,
}: {
  initial: Initial;
  existing: IssueTemplate | undefined;
  projects: Project[];
  labels: Label[];
  members: { id: string; name: string }[];
}) {
  const [chosen, setChosen] = useState(initial.labels?.map((l) => l.id) ?? []);
  return (
    <Dialog
      title={existing ? tr("编辑模板", "Edit template") : tr("新建模板", "New template")}
      submit={tr("保存", "Save")}
      onSubmit={async (form) => {
        const project = textOf(form, "project");
        const fields = {
          name: textOf(form, "name"),
          title: textOf(form, "title"),
          description: textOf(form, "description"),
          acceptance: textOf(form, "acceptance"),
          priority: textOf(form, "priority") as Priority,
          assignee: textOf(form, "assignee") || null,
          labels: chosen,
        };
        if (existing) {
          const { id: template, version } = existing;
          await write("template.update", { template, version, ...fields });
        } else await write("template.create", { ...fields, ...(project && { project }) });
        toast(tr("模板已保存", "Template saved"));
      }}
    >
      <input
        name="name"
        required
        data-focus
        aria-label={tr("模板名称", "Template name")}
        placeholder={tr("模板名称", "Template name")}
        defaultValue={initial.name}
      />
      <input
        name="title"
        className="title"
        aria-label={tr("标题", "Title")}
        placeholder={tr("标题", "Title")}
        defaultValue={initial.title}
      />
      <textarea
        name="description"
        rows={5}
        aria-label={tr("描述", "Description")}
        placeholder={tr("描述", "Description")}
        defaultValue={initial.description}
        {...uploads}
      />
      <textarea
        name="acceptance"
        rows={3}
        aria-label={tr("验收标准", "Acceptance criteria")}
        placeholder={tr("验收标准", "Acceptance criteria")}
        defaultValue={initial.acceptance}
        {...uploads}
      />
      <div className="properties-row">
        <select
          name="project"
          aria-label={tr("项目", "Project")}
          defaultValue={initial.project?.id ?? ""}
          disabled={existing !== undefined}
        >
          <option value="">{tr("所有项目", "All projects")}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.key} {p.name}
            </option>
          ))}
        </select>
        <select
          name="priority"
          aria-label={tr("优先级", "Priority")}
          defaultValue={initial.priority ?? "none"}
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
          defaultValue={initial.assignee?.id ?? ""}
        >
          <option value="">{tr("无经办人", "No assignee")}</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
      <LabelChips labels={labels} chosen={chosen} onChange={setChosen} />
    </Dialog>
  );
}

/** 从模板新建任务。还没有模板时直接建一个。 */
export const openTemplateMenu = (project?: string, anchor?: Anchor) =>
  attempt(async () => {
    const templates = await read("template.list", project ? { project } : {});
    if (!templates.length) return editTemplate();
    openMenu({
      anchor,
      placeholder: tr("从模板新建任务", "New issue from template"),
      items: templates.map((template) => ({
        key: template.id,
        label: template.name,
        icon: <LayoutTemplate />,
        ...(template.project && { hint: template.project.key }),
        run: () =>
          void createIssue({
            project: template.project?.id ?? project,
            template,
          }),
      })),
    });
  });
