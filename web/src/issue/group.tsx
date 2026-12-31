import { Plus } from "lucide-react";
import type { GroupBy, Phase, Priority } from "../../../src/contract/index.ts";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar, Dot, labelColor } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { PhaseIcon, PriorityIcon } from "../ui/icons.tsx";
import { createIssue } from "./create.tsx";
import type { Section } from "./sections.ts";

export function GroupMark({ section, groupBy }: { section: Section; groupBy: GroupBy }) {
  const [first] = section.items;
  const { data: labels } = useRead("label.list", {}, groupBy.field === "label_group");
  if (groupBy.field === "phase") return <PhaseIcon phase={section.key as Phase} />;
  if (groupBy.field === "status") return first ? <PhaseIcon phase={first.phase} /> : null;
  if (groupBy.field === "priority") return <PriorityIcon priority={section.key as Priority} />;
  if (groupBy.field === "assignee") return <Avatar member={first?.assignee ?? null} />;
  const label = labels?.find((l) => l.id === section.key);
  return label ? <Dot color={labelColor(label)} /> : null;
}

export function AddToGroup({
  section,
  groupBy,
  project,
}: {
  section: Section;
  groupBy: GroupBy;
  project: string | undefined;
}) {
  const open = section.key === "todo" || section.key === "backlog";
  if (!(groupBy.field === "phase" && open) && groupBy.field !== "project") return null;
  return (
    <IconButton
      label={tr("新建任务", "New issue")}
      onClick={() =>
        void createIssue({
          project: groupBy.field === "project" ? (section.key ?? undefined) : project,
        })
      }
    >
      <Plus />
    </IconButton>
  );
}
