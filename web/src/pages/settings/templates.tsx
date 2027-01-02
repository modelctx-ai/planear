import { LayoutTemplate, Plus, Trash2 } from "lucide-react";
import { editTemplate } from "../../issue/template.tsx";
import { useRead, write } from "../../lib/api.ts";
import { tr } from "../../lib/i18n.ts";
import { ProjectChip } from "../../project/chip.tsx";
import { IconButton } from "../../ui/controls.tsx";
import { confirmMenu } from "../../ui/overlay.tsx";
import { Empty, Failed, Page } from "../../ui/page.tsx";

/** 新建任务时可套用的模板。 */
export function TemplateSettings() {
  const { data: templates, error } = useRead("template.list", {});
  return (
    <Page
      title={tr("模板", "Templates")}
      actions={
        <button type="button" className="quiet" onClick={() => void editTemplate()}>
          <Plus /> {tr("新建模板", "New template")}
        </button>
      }
    >
      <Failed error={error} />
      {templates?.length === 0 && (
        <Empty
          icon={<LayoutTemplate />}
          action={{ name: tr("新建模板", "New template"), run: () => editTemplate() }}
        >
          {tr("没有模板", "No templates")}
        </Empty>
      )}
      {templates && templates.length > 0 && (
        <div className="card">
          {templates.map((template) => (
            <div key={template.id} className="line">
              <button
                type="button"
                className="bare grow"
                onClick={() => void editTemplate(template, template)}
              >
                <span className="truncate">{template.name}</span>
              </button>
              {template.project && (
                <ProjectChip id={template.project.id} name={template.project.name} />
              )}
              <IconButton
                label={tr("删除模板", "Delete template")}
                onClick={(event) =>
                  confirmMenu(
                    tr("删除模板", "Delete template"),
                    tr(`删除“${template.name}”`, `Delete “${template.name}”`),
                    () => write("template.delete", { template: template.id }),
                    event.currentTarget,
                  )
                }
              >
                <Trash2 />
              </IconButton>
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}
