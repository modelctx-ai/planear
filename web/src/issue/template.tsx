import { LayoutTemplate } from "lucide-react";
import type { IssueTemplate } from "../../../src/contract/index.ts";
import { read, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { type Anchor, attempt, openDialog, openMenu, toast } from "../ui/overlay.tsx";
import { type Content, ContentFields, choicesFor, contentOf } from "./content-fields.tsx";
import { createIssue } from "./create.tsx";

type Initial = Content & { name?: string; project?: { id: string } | null };

/** 新建模板，或修改已有的。initial 可以来自现成的任务。 */
export async function editTemplate(given: Initial = {}, existing?: IssueTemplate) {
  const initial: Initial = existing ?? given;
  await attempt(async () => {
    const [projects, choices] = await Promise.all([read("project.list", {}), choicesFor(initial)]);
    openDialog(
      <Dialog
        title={existing ? tr("编辑模板", "Edit template") : tr("新建模板", "New template")}
        submit={tr("保存", "Save")}
        onSubmit={async (form) => {
          const project = textOf(form, "project");
          const fields = { name: textOf(form, "name"), ...contentOf(form) };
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
        <ContentFields initial={initial} {...choices}>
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
        </ContentFields>
      </Dialog>,
    );
  });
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
