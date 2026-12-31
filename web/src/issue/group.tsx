import { Plus } from "lucide-react";
import type { GroupBy, Phase, Priority } from "../../../src/contract/index.ts";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar, Dot, labelColor } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { PhaseIcon, PriorityIcon, TeamIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { isOpen } from "./change.ts";
import { createIssue, type IssueDefaults } from "./create.tsx";
import { pointsName, useEstimated } from "./estimate.tsx";
import type { Section } from "./sections.ts";

export function GroupMark({ section, groupBy }: { section: Section; groupBy: GroupBy }) {
  const { field } = groupBy;
  const [first] = section.items;
  const byLabel = field === "label" || field === "label_group";
  const { data: labels } = useRead("label.list", {}, byLabel);
  const { data: members } = useRead("member.list", {}, field === "assignee");
  const { data: projects } = useRead("project.list", {}, field === "project");
  const { data: teams } = useRead("team.list", {}, field === "team");
  if (field === "phase") return <PhaseIcon phase={section.key as Phase} />;
  if (field === "status") return first ? <PhaseIcon phase={first.phase} /> : null;
  if (field === "priority") return <PriorityIcon priority={section.key as Priority} />;
  if (field === "project") {
    const project = projects?.find((p) => p.id === section.key);
    return <ObjectIcon kind="project" of={project} />;
  }
  if (field === "team") return <TeamIcon team={teams?.find((t) => t.id === section.key) ?? null} />;
  if (field === "assignee")
    return <Avatar member={members?.find((m) => m.id === section.key) ?? null} />;
  const label = byLabel && labels?.find((l) => l.id === section.key);
  return label ? <Dot color={labelColor(label)} /> : null;
}

/** 数量，使用预估时后接总点数。 */
export function GroupCount({ section: { count, points } }: { section: Section }) {
  const estimated = useEstimated().any;
  return (
    <span className="count">
      {count}
      {estimated && points > 0 && ` · ${pointsName(points)}`}
    </span>
  );
}

/** 按进度分组时所在的进度，用来给组标题着色。 */
export const phaseOf = ({ key, items: [first] }: Section, { field }: GroupBy) =>
  field === "phase" ? (key as Phase) : field === "status" ? first?.phase : undefined;

/** 在某组新建任务时预填的属性。不能直接新建到这一组时为空。 */
export function presetOf(
  { key, items: [first] }: Section,
  { field }: GroupBy,
): Omit<IssueDefaults, "draft"> | null {
  switch (field) {
    case "phase":
      return isOpen(key as Phase) ? { phase: key as Phase } : null;
    case "status":
      return first && isOpen(first.phase)
        ? { project: first.projectId, status: first.status }
        : null;
    case "priority":
      return { priority: key as Priority };
    case "project":
      return key ? { project: key } : null;
    case "assignee":
      return key ? { assignee: key } : {};
    case "label":
    case "label_group":
      return key ? { labels: [key] } : {};
    case "milestone":
      return key ? (first ? { project: first.projectId, milestone: key } : null) : {};
    case "cycle":
      return key ? (first ? { project: first.projectId, cycle: key } : null) : {};
    case "team":
      return null;
  }
}

export function AddToGroup({
  presets,
  project,
  wide = false,
}: {
  /** 所在的组与子组各自预填的属性。 */
  presets: (Omit<IssueDefaults, "draft"> | null)[];
  project: string | undefined;
  /** 看板每格末尾占满一行的按钮，悬停才出现。 */
  wide?: boolean;
}) {
  if (presets.includes(null)) return null;
  return (
    <IconButton
      label={tr("新建任务", "New issue")}
      {...(wide && { className: "add-card" })}
      onClick={() => void createIssue(Object.assign({ project }, ...presets))}
    >
      <Plus />
    </IconButton>
  );
}
