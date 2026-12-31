import { ChevronRight, Ellipsis, Eye } from "lucide-react";
import { Link } from "wouter";
import type { DisplayProperty, GroupBy, Issue, ViewDisplay } from "../../../src/contract/index.ts";
import { tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { IconButton } from "../ui/controls.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { openMenu } from "../ui/overlay.tsx";
import type { useDrag } from "./drag.ts";
import { AddToGroup, GroupMark, phaseOf, presetOf } from "./group.tsx";
import { classOf, type Picking, Property, pointerOf } from "./row.tsx";
import type { Section } from "./sections.ts";
import { Signals } from "./signals.tsx";

export function Board({
  sections,
  lanes,
  laneItems,
  groupBy,
  subGroupBy,
  display,
  update,
  parentOf,
  collapsed,
  fold,
  project,
  shown,
  activeId,
  onActive,
  pickingOf,
  drag,
}: {
  sections: Section[];
  /** 横向泳道，没有子分组时为空。 */
  lanes: Section[] | null;
  laneItems: (section: Section, lane: Section) => Issue[];
  groupBy: GroupBy;
  subGroupBy: GroupBy | null;
  display: ViewDisplay;
  update: (patch: Partial<ViewDisplay>) => void;
  parentOf: (issue: Issue) => Issue | undefined;
  collapsed: ReadonlySet<string>;
  fold: (key: string) => void;
  project: string | undefined;
  shown: ReadonlySet<string>;
  activeId: string | undefined;
  onActive: (id: string) => void;
  pickingOf: (issue: Issue) => Picking;
  drag: ReturnType<typeof useDrag>;
}) {
  const { hiddenGroups: hidden, emptyGroups } = display;
  // 没有取值的一组记作空字符串。空列默认也收在右边。
  const isEmpty = (section: Section) => !emptyGroups && section.count === 0;
  const isHidden = (section: Section) => hidden.includes(section.key ?? "") || isEmpty(section);
  const columns = sections.filter((section) => !isHidden(section));
  const folded = sections.filter(isHidden);

  const heading = (section: Section) => (
    <h2 className="group" data-phase={phaseOf(section, groupBy)}>
      <GroupMark section={section} groupBy={groupBy} />
      <span className="truncate">{section.name}</span>
      <span className="count">{section.count}</span>
      <span className="grow" />
      <IconButton
        label={tr(`${section.name}的操作`, `${section.name} actions`)}
        className="column-menu"
        onClick={(event) =>
          openMenu({
            anchor: event.currentTarget,
            placeholder: section.name,
            items: [
              {
                key: "hide",
                label: tr("隐藏这一列", "Hide column"),
                run: () => update({ hiddenGroups: [...hidden, section.key ?? ""] }),
              },
            ],
          })
        }
      >
        <Ellipsis />
      </IconButton>
      <AddToGroup presets={[presetOf(section, groupBy)]} project={project} />
    </h2>
  );
  const cards = (section: Section, items: Issue[], lane: string | null) =>
    items.map((issue) => (
      <article
        key={issue.id}
        className={classOf("card", issue, activeId, pickingOf(issue))}
        data-issue={issue.identifier}
        onPointerMove={() => onActive(issue.id)}
        {...pointerOf(issue, pickingOf(issue))}
        {...drag.item(issue, section.key, lane)}
      >
        <div className="card-top">
          {shown.has("identifier") && <Property name="identifier" issue={issue} />}
          <ParentName issue={parentOf(issue)} />
          <Signals issue={issue} />
          <span className="grow" />
          {shown.has("assignee") && <Property name="assignee" issue={issue} />}
        </div>
        <Link href={issuePath(issue)} draggable={false} className="card-title">
          {shown.has("status") && <PhaseIcon phase={issue.phase} title={issue.status.name} />}
          {issue.title}
        </Link>
        <div className="card-bottom">
          {CARD.filter((name) => shown.has(name)).map((name) => (
            <Property key={name} name={name} issue={issue} />
          ))}
        </div>
        {DATES.some((name) => shown.has(name)) && (
          <div className="card-dates">
            {DATES.filter((name) => shown.has(name)).map((name) => (
              <Property key={name} name={name} issue={issue} />
            ))}
          </div>
        )}
      </article>
    ));
  /** 收起的列仍可作为拖放目标。 */
  const others = folded.length > 0 && (
    <section className="hidden-columns" aria-label={tr("隐藏的列", "Hidden columns")}>
      <h2 className="group">{tr("隐藏的列", "Hidden columns")}</h2>
      {folded.map((section) => (
        <button
          key={section.key}
          type="button"
          title={tr("显示这一列", "Show column")}
          onClick={() =>
            update(
              isEmpty(section)
                ? { emptyGroups: true }
                : { hiddenGroups: hidden.filter((key) => key !== (section.key ?? "")) },
            )
          }
          {...(!lanes && drag.group(section.key))}
        >
          <GroupMark section={section} groupBy={groupBy} />
          <span className="truncate">{section.name}</span>
          <span className="count">{section.count}</span>
          <span className="grow" />
          <Eye />
        </button>
      ))}
    </section>
  );

  if (!lanes || !subGroupBy) {
    return (
      <div className="board">
        {columns.map((section) => (
          <section key={section.key} className="column" {...drag.group(section.key)}>
            {heading(section)}
            <div className="cards">
              {cards(section, section.items, null)}
              <AddToGroup wide presets={[presetOf(section, groupBy)]} project={project} />
            </div>
          </section>
        ))}
        {others}
      </div>
    );
  }
  return (
    <div className="board lanes">
      <div className="lane-columns heads">
        {columns.map((section) => (
          <div key={section.key} className="column">
            {heading(section)}
          </div>
        ))}
        {others}
      </div>
      {lanes.map((lane) => {
        const key = `lane ${lane.key}`;
        const open = !collapsed.has(key);
        return (
          <section key={key} className="lane" aria-label={lane.name}>
            <h3 className="sub-group" data-phase={phaseOf(lane, subGroupBy)}>
              <button type="button" className="bare" aria-expanded={open} onClick={() => fold(key)}>
                <ChevronRight className="chevron" />
                <GroupMark section={lane} groupBy={subGroupBy} />
                {lane.name}
                <span className="count">{lane.count}</span>
              </button>
            </h3>
            {open && (
              <div className="lane-columns">
                {columns.map((section) => (
                  <div key={section.key} className="column" {...drag.group(section.key, lane.key)}>
                    <div className="cards">
                      {cards(section, laneItems(section, lane), lane.key)}
                      <AddToGroup
                        wide
                        presets={[presetOf(section, groupBy), presetOf(lane, subGroupBy)]}
                        project={project}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

const CARD: DisplayProperty[] = [
  "priority",
  "subIssues",
  "labels",
  "project",
  "milestone",
  "cycle",
  "dueDate",
  "claimant",
  "creator",
];
const DATES: DisplayProperty[] = ["created", "updated"];

const ParentName = ({ issue }: { issue: Issue | undefined }) =>
  issue ? <span className="card-parent truncate">› {issue.title}</span> : null;
