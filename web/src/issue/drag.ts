import { type DragEvent, useState } from "react";
import type { GroupBy, Issue, Phase, Priority } from "../../../src/contract/index.ts";
import { read, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { isOpen } from "../lib/phase.ts";
import { isTouch } from "../ui/hold.ts";
import { attempt } from "../ui/overlay.tsx";
import { findShown } from "../ui/screen.ts";
import { remember, together } from "../ui/undo.ts";
import { change, updateIssue } from "./change.ts";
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
      return (issue: Issue) => change(issue, { assignee: key });
    default:
      return null;
  }
}

/** 手动排序时的方向。null 表示不是手动排序。 */
export type Manual = "asc" | "desc" | null;

export async function reorder(issue: Issue, other: string, below: boolean, manual: Manual) {
  const place = (next: string, under: boolean) =>
    write("issue.reorder", {
      issue: issue.id,
      [under === (manual === "asc") ? "after" : "before"]: next,
    });
  const back = neighborOf(issue);
  await place(other, below);
  if (back)
    remember({
      versions: new Map(),
      revert: async () => {
        await place(back.issue, back.below);
        return [];
      },
    });
}
/** 列表中紧挨着它的一条，撤销时据此放回原处。 */
function neighborOf(issue: Issue) {
  const own = findShown(`main [data-issue="${issue.identifier}"]`);
  const after = own?.nextElementSibling?.getAttribute("data-issue");
  if (after) return { issue: after, below: false };
  const before = own?.previousElementSibling?.getAttribute("data-issue");
  return before ? { issue: before, below: true } : null;
}

/** 跟着指针的是条数，不是被拖的那一行。 */
function showCount(event: DragEvent, count: number) {
  const mark = document.createElement("span");
  mark.className = "drag-count";
  mark.textContent = tr(`${count} 条任务`, plural(count, "issue"));
  document.body.append(mark);
  event.dataTransfer.setDragImage(mark, -8, -8);
  setTimeout(() => mark.remove());
}

type Key = string | null;
/** 所在的组与子组。没有子分组时 lane 恒为空。 */
interface Place {
  section: Key;
  lane: Key;
}
interface Spot extends Place {
  id?: string;
  below?: boolean;
}

/** 拖动已选中的一条时，连同其余已选的一起移动。 */
interface Selection {
  of: (issue: Issue) => Issue[];
  isIn: (issue: Issue, groupBy: GroupBy, key: Key) => boolean;
}

/**
 * 列表与看板共用的拖动：放到另一组时改对应属性，手动排序时还能放到两条之间。
 * 不提前移动：成功后随数据刷新，被拒绝则留在原位并提示原因。
 */
export function useDrag(
  groupBy: GroupBy | null,
  subGroupBy: GroupBy | null,
  manual: Manual,
  selection?: Selection,
) {
  const [dragging, setDragging] = useState<{ issue: Issue; from: Place } | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const isSame = (a: Place, b: Place) => a.section === b.section && a.lane === b.lane;
  /** 从一处移到另一处要执行的操作，不能移时为空。 */
  const dropsOf = (from: Place, to: Place) => {
    const drops = [
      ...(to.section === from.section ? [] : [dropOf(groupBy, to.section)]),
      ...(to.lane === from.lane ? [] : [dropOf(subGroupBy, to.lane)]),
    ];
    const possible = drops.filter((drop) => drop !== null);
    return possible.length === drops.length ? possible : null;
  };
  const accepts = (to: Place) =>
    dragging !== null &&
    (isSame(dragging.from, to) ? manual !== null : dropsOf(dragging.from, to) !== null);

  const over = (event: DragEvent, next: Spot) => {
    if (!accepts(next)) return;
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
    if (!at || !held || !accepts(at)) return;
    const { issue, from } = held;
    const others = (selection?.of(issue) ?? []).filter(({ id }) => id !== issue.id);
    void attempt(() =>
      together(async () => {
        if (others.length) await checkBatch(issue, at);
        if (!(await carry(issue, from, at))) return;
        for (const other of others) if (!(await join(other, at))) return;
        if (manual && at.id && at.id !== issue.id)
          await reorder(issue, at.id, at.below ?? false, manual);
      }),
    );
  };
  /** 领取、交付、验收和取消要逐条进行，不能一次拖多条。 */
  const checkBatch = async (issue: Issue, to: Place) => {
    for (const [field, key] of [
      [groupBy?.field, to.section],
      [subGroupBy?.field, to.lane],
    ]) {
      let phase = field === "phase" ? key : null;
      if (field === "status") {
        const { statuses } = await read("project.get", { project: issue.projectId });
        phase = statuses.find(({ id }) => id === key)?.phase ?? null;
      }
      if (phase && !isOpen(phase as Phase))
        throw new Error(tr("一次只能对一条任务这样做", "This works on one issue at a time"));
    }
  };
  /** 把另一条已选的也移到该处，已在那里的属性不改。 */
  const join = async (issue: Issue, to: Place) => {
    const dimensions = [
      [groupBy, to.section],
      [subGroupBy, to.lane],
    ] as const;
    let current = issue;
    for (const [field, key] of dimensions) {
      if (!field || selection?.isIn(current, field, key)) continue;
      if ((await dropOf(field, key)?.(current)) === false) return false;
      current = await read("issue.get", { issue: issue.id });
    }
    return true;
  };
  /** 执行移动，被拒绝或取消时为假。 */
  const carry = async (issue: Issue, from: Place, to: Place) => {
    let current = issue;
    for (const [index, run] of (dropsOf(from, to) ?? []).entries()) {
      // 前一项改动会使版本变化，重新读取后再改下一项。
      if (index > 0) current = await read("issue.get", { issue: issue.id });
      if ((await run(current)) === false) return false;
    }
    return true;
  };

  return {
    /** 不拖动，直接移到另一组。 */
    moveTo: (issue: Issue, from: Key, to: Key) => {
      const [here, there] = [from, to].map((section): Place => ({ section, lane: null }));
      if (here && there && dropsOf(here, there))
        void attempt(() => together(() => carry(issue, here, there)));
    },
    /** 可拖动，也可放在它前后的任务。 */
    item: (issue: Issue, section: Key, lane: Key = null) => ({
      // 手指长按用来打开菜单，不拖动。
      draggable:
        !isTouch() &&
        (manual !== null || dropOf(groupBy, section) !== null || dropOf(subGroupBy, lane) !== null),
      onDragStart: (event: DragEvent) => {
        event.dataTransfer.effectAllowed = "move";
        const count = selection?.of(issue).length ?? 1;
        event.dataTransfer.setData("text/plain", issue.identifier);
        if (count > 1) showCount(event, count);
        setDragging({ issue, from: { section, lane } });
      },
      onDragEnd: () => {
        setDragging(null);
        setSpot(null);
      },
      ...(manual && {
        onDragOver: (event: DragEvent) => {
          const box = event.currentTarget.getBoundingClientRect();
          const below = event.clientY > box.top + box.height / 2;
          over(event, { section, lane, id: issue.id, below });
        },
      }),
      ...(manual &&
        dragging &&
        spot?.id === issue.id &&
        isSame(spot, { section, lane }) && { "data-drop": spot.below ? "below" : "above" }),
    }),
    /** 整组作为放置目标。 */
    group: (section: Key, lane: Key = null) => ({
      onDragOver: (event: DragEvent) => over(event, { section, lane }),
      onDrop: drop,
      ...(dragging &&
        spot !== null &&
        isSame(spot, { section, lane }) &&
        !isSame(dragging.from, spot) && { "data-over": true }),
    }),
  };
}
