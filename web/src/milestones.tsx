import { Ellipsis, Plus } from "lucide-react";
import { Link } from "wouter";
import type { Milestone, Project } from "../../src/contract/index.ts";
import { write } from "./api.ts";
import { Ring, Time, today } from "./bits.tsx";
import { attempt, Dialog, IconButton, type MenuItem, openDialog, openMenu, textOf } from "./ui.tsx";

/** 项目概览中的里程碑，按次序排列。点击查看其中的任务。 */
export function Milestones({ project }: { project: Project }) {
  const { milestones } = project;
  return (
    <section>
      <h3>
        里程碑
        <IconButton label="新建里程碑" onClick={() => editMilestone(project)}>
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
              label={`${milestone.name}的操作`}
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
    { key: "edit", label: "修改", run: () => editMilestone(project, milestone) },
    index > 0 && { key: "up", label: "上移", run: move(index - 1) },
    index < project.milestones.length - 1 && { key: "down", label: "下移", run: move(index + 1) },
    {
      key: "delete",
      label: "删除",
      run: () => void attempt(() => write("milestone.delete", target)),
    },
  ];
  openMenu({ anchor, placeholder: milestone.name, items: items.filter((item) => item !== false) });
}

const editMilestone = (project: Project, milestone?: Milestone) =>
  openDialog(
    <Dialog
      title={milestone ? "修改里程碑" : "新建里程碑"}
      submit={milestone ? "保存" : "新建"}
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
          aria-label="名称"
          placeholder="名称"
          defaultValue={milestone?.name}
        />
        <input
          name="targetDate"
          type="date"
          aria-label="目标日期"
          defaultValue={milestone?.targetDate ?? ""}
        />
      </div>
      <textarea
        name="description"
        rows={3}
        aria-label="说明"
        placeholder="说明"
        defaultValue={milestone?.description}
      />
    </Dialog>,
  );
