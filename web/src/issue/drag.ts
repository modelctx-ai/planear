import { type DragEvent, useState } from "react";
import type { GroupBy, Issue, Phase, Priority } from "../../../src/contract/index.ts";
import { read, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { attempt } from "../ui/overlay.tsx";
import { updateIssue } from "./change.ts";
import { moveTo } from "./status.tsx";

/** 拖到另一组时执行的操作，结果为假表示没有改成。没有对应操作的分组不能拖动。 */
function dropOf(groupBy: GroupBy | null, key: string | null) {
  switch (groupBy?.field) {
    case "phase":
      return (issue: Issue) => moveTo(issue, { phase: key as Phase });
    case "status":
      return async (issue: Issue) => {
        const { statuses } = await read("project.get", { project: issue.projectId });
        const status = statuses.find((s) => s.id === key);
        if (!status)
          throw new Error(
            tr("不能移到其他项目的状态", "Cannot move to a status of another project"),
          );
        return moveTo(issue, status);
      };
    case "priority":
      return (issue: Issue) => updateIssue(issue, { priority: key as Priority });
    case "milestone":
      return (issue: Issue) => updateIssue(issue, { milestone: key });
    case "cycle":
      return (issue: Issue) => updateIssue(issue, { cycle: key });
    case "assignee":
      return (issue: Issue) => write("issue.assign", { issue: issue.id, assignee: key });
    default:
      return null;
  }
}

/** 手动排序时的方向。null 表示不是手动排序。 */
export type Manual = "asc" | "desc" | null;

export const reorder = (issue: Issue, other: Pick<Issue, "id">, below: boolean, manual: Manual) =>
  write("issue.reorder", {
    issue: issue.id,
    [below === (manual === "asc") ? "after" : "before"]: other.id,
  });

interface Spot {
  section: string | null;
  id?: string;
  below?: boolean;
}

/**
 * 列表与看板共用的拖动：放到另一组时改对应属性，手动排序时还能放到两条之间。
 * 不提前移动：成功后随数据刷新，被拒绝则留在原位并提示原因。
 */
export function useDrag(groupBy: GroupBy | null, manual: Manual) {
  const [dragging, setDragging] = useState<{ issue: Issue; from: string | null } | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const accepts = (section: string | null) =>
    dragging !== null &&
    (section === dragging.from ? manual !== null : dropOf(groupBy, section) !== null);

  const over = (event: DragEvent, next: Spot) => {
    if (!accepts(next.section)) return;
    event.preventDefault();
    event.stopPropagation();
    setSpot(next);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const at = spot;
    const held = dragging;
    setDragging(null);
    setSpot(null);
    if (!at || !held || !accepts(at.section)) return;
    const { issue, from } = held;
    void attempt(async () => {
      if (at.section !== from && (await dropOf(groupBy, at.section)?.(issue)) === false) return;
      if (manual && at.id && at.id !== issue.id)
        await reorder(issue, { id: at.id }, at.below ?? false, manual);
    });
  };

  return {
    /** 可拖动，也可放在它前后的任务。 */
    item: (issue: Issue, section: string | null) => ({
      draggable: manual !== null || dropOf(groupBy, section) !== null,
      onDragStart: (event: DragEvent) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", issue.identifier);
        setDragging({ issue, from: section });
      },
      onDragEnd: () => {
        setDragging(null);
        setSpot(null);
      },
      ...(manual && {
        onDragOver: (event: DragEvent) => {
          const box = event.currentTarget.getBoundingClientRect();
          const below = event.clientY > box.top + box.height / 2;
          over(event, { section, id: issue.id, below });
        },
      }),
      ...(manual &&
        dragging &&
        spot?.id === issue.id &&
        spot.section === section && { "data-drop": spot.below ? "below" : "above" }),
    }),
    /** 整组作为放置目标。 */
    group: (section: string | null) => ({
      onDragOver: (event: DragEvent) => over(event, { section }),
      onDrop: drop,
      ...(dragging &&
        spot?.section === section &&
        section !== dragging.from && { "data-over": true }),
    }),
  };
}
