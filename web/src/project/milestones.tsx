import { Ellipsis, Plus } from "lucide-react";
import { Link } from "wouter";
import type { Milestone, Project } from "../../../src/contract/index.ts";
import { MarkdownField } from "../common/field.tsx";
import { write } from "../lib/api.ts";
import { today } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { Ring, Time } from "../ui/bits.tsx";
import { DateInput, IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { attempt, type MenuItem, openDialog, openMenu } from "../ui/overlay.tsx";

/** 项目概览中的里程碑，按次序排列。点击查看其中的任务。 */
export function Milestones({ project }: { project: Project }) {
  const { milestones } = project;
  return (
    <section>
      <h3>
        {tr("里程碑", "Milestones")}
        <IconButton
          label={tr("新建里程碑", "New milestone")}
          onClick={() => editMilestone(project)}
        >
          <Plus />
        </IconButton>
      </h3>
      {milestones.map((milestone, index) => {
        const { completion, targetDate } = milestone;
        const query = {
          filter: { all: [{ field: "milestone", op: "in", values: [milestone.id] }] },
          display: { groupBy: { field: "phase" } },
        };
        const late =
          targetDate && targetDate < today() && completion.done < completion.total ? "late" : "";
        return (
          <div key={milestone.id} className="milestone" title={milestone.description}>
            <Ring {...completion} />
            <Link
              href={`/project/${project.key}/issues?q=${encodeURIComponent(JSON.stringify(query))}`}
              className="grow truncate"
            >
              {milestone.name}
            </Link>
            {targetDate && (
              <span className={`muted ${late}`}>
                <Time at={targetDate} date />
              </span>
            )}
            <span className="ratio">
              {completion.done}/{completion.total}
            </span>
            <IconButton
              label={tr(`${milestone.name}的操作`, `${milestone.name} actions`)}
              onClick={(event) => openActions(project, index, event.currentTarget)}
            >
              <Ellipsis />
            </IconButton>
          </div>
        );
      })}
    </section>
  );
}

function openActions(project: Project, index: number, anchor: Element) {
  const milestone = project.milestones[index];
  if (!milestone) return;
  const target = { project: project.id, milestone: milestone.id };
  const move = (position: number) => () =>
    void attempt(() => write("milestone.update", { ...target, position }));
  const items: (MenuItem | false)[] = [
    { key: "edit", label: tr("修改", "Edit"), run: () => editMilestone(project, milestone) },
    index > 0 && { key: "up", label: tr("上移", "Move up"), run: move(index - 1) },
    index < project.milestones.length - 1 && {
      key: "down",
      label: tr("下移", "Move down"),
      run: move(index + 1),
    },
    {
      key: "delete",
      label: tr("删除", "Delete"),
      run: () => void attempt(() => write("milestone.delete", target)),
    },
  ];
  openMenu({ anchor, placeholder: milestone.name, items: items.filter((item) => item !== false) });
}

const editMilestone = (project: Project, milestone?: Milestone) =>
  openDialog(
    <Dialog
      title={milestone ? tr("修改里程碑", "Edit milestone") : tr("新建里程碑", "New milestone")}
      submit={milestone ? tr("保存", "Save") : tr("新建", "Create")}
      onSubmit={(form) => {
        const fields = {
          project: project.id,
          name: textOf(form, "name"),
          description: textOf(form, "description"),
          targetDate: textOf(form, "targetDate") || null,
        };
        return milestone
          ? write("milestone.update", { ...fields, milestone: milestone.id })
          : write("milestone.create", fields);
      }}
    >
      <div className="pair">
        <input
          name="name"
          required
          data-focus
          aria-label={tr("名称", "Name")}
          placeholder={tr("名称", "Name")}
          defaultValue={milestone?.name}
        />
        <DateInput
          name="targetDate"
          label={tr("目标日期", "Target date")}
          empty={tr("目标日期", "Target date")}
          defaultValue={milestone?.targetDate ?? ""}
        />
      </div>
      <MarkdownField
        name="description"
        rows={3}
        aria-label={tr("说明", "Description")}
        placeholder={tr("说明", "Description")}
        defaultValue={milestone?.description}
      />
    </Dialog>,
  );
