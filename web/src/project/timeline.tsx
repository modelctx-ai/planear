import { type CSSProperties, type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import type { OperationInput, Project } from "../../../src/contract/index.ts";
import { write } from "../lib/api.ts";
import { dateOf, shortDate } from "../lib/date.ts";
import { REGION, tr } from "../lib/i18n.ts";
import { StateIcon } from "../ui/icons.tsx";
import { tint } from "../ui/object-icon.tsx";
import { attempt } from "../ui/overlay.tsx";
import { GroupTitle } from "./cells.tsx";
import type { ProjectField } from "./fields.tsx";
import { type Group, ratio } from "./query.ts";

const DAY = 86_400_000;
/** 一天的宽度。 */
const SCALES = { week: 16, month: 5, quarter: 2 };
type Scale = keyof typeof SCALES;
const SCALE_NAMES: Record<Scale, string> = {
  week: tr("周", "Week"),
  month: tr("月", "Month"),
  quarter: tr("季", "Quarter"),
};
const STORED = "timeline-scale";
/** 与 .timeline-name 的宽度一致。手机上让出位置给时间轴。 */
const NAME_WIDTH = innerWidth <= 480 ? 132 : 220;

const at = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00`);
const dated = ({ startDate, targetDate }: Project) => Boolean(startDate || targetDate);
/** 从开始日期（没有则为创建日期）到目标日期。没有目标日期的画到结束或今天，右端渐隐。 */
function spanOf(project: Project) {
  const from = at(project.startDate ?? dateOf(new Date(project.createdAt)));
  const { targetDate, endedAt } = project;
  const to = targetDate ? at(targetDate) : at(dateOf(endedAt ? new Date(endedAt) : new Date()));
  return { from, to: Math.max(from, to) };
}

/** 横轴：第几天与日期、横坐标互换。 */
interface Axis {
  indexOf: (time: number) => number;
  day: (index: number) => string;
  x: (index: number) => number;
  today: number;
}

export function Timeline({ groups, groupBy }: { groups: Group[]; groupBy: ProjectField | null }) {
  const [scale, setScale] = useState<Scale>(
    () => (localStorage.getItem(STORED) as Scale | null) ?? "month",
  );
  const wide = SCALES[scale];
  const today = at(dateOf(new Date()));
  const spans = groups.flatMap((group) => group.projects.filter(dated).map(spanOf));
  const first = new Date(Math.min(today, ...spans.map((s) => s.from)));
  const last = new Date(Math.max(today, ...spans.map((s) => s.to)));
  const months: Date[] = [];
  // 两边各多画一个月，日期可以往外拖。
  const cursor = new Date(first.getFullYear(), first.getMonth() - 1, 1);
  const end = new Date(last.getFullYear(), last.getMonth() + 1, 28);
  const least = scale === "quarter" ? 24 : 7;
  while (cursor <= end || months.length < least) {
    months.push(new Date(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }
  const start = months[0] as Date;
  const indexOf = (time: number) => Math.round((time - start.getTime()) / DAY);
  const axis: Axis = {
    indexOf,
    day: (index) => dateOf(new Date(start.getFullYear(), start.getMonth(), 1 + index)),
    x: (index) => index * wide,
    today: indexOf(today),
  };
  const days = indexOf(cursor.getTime());
  const box = useRef<HTMLDivElement>(null);
  const scrollTo = (index: number) => {
    if (box.current)
      box.current.scrollLeft = axis.x(index) + NAME_WIDTH - box.current.clientWidth * 0.6;
  };
  // 打开时停在今天附近；所有项目都早已到期时停在最后一个的末尾，不留一屏空白。
  const anchor = spans.length
    ? Math.min(axis.today, indexOf(Math.max(...spans.map((s) => s.to))))
    : axis.today;
  // 只在打开和换刻度时定位，拖动日期后不跳
  useLayoutEffect(() => scrollTo(anchor), [scale]);

  const marks =
    scale === "week"
      ? Array.from({ length: days }, (_, index) => index).filter(
          (index) => new Date(`${axis.day(index)}T00:00:00`).getDay() === 1,
        )
      : months
          .filter((month) => scale === "month" || month.getMonth() % 3 === 0)
          .map((month) => indexOf(month.getTime()));
  const markName = (index: number) => {
    const date = new Date(`${axis.day(index)}T00:00:00`);
    if (scale === "week") return shortDate(date);
    if (date.getMonth() === 0) return date.toLocaleDateString(REGION, { year: "numeric" });
    if (scale === "quarter") return `Q${date.getMonth() / 3 + 1}`;
    return date.toLocaleDateString(REGION, { month: tr("long", "short") });
  };
  return (
    <div className="timeline" ref={box}>
      <div
        className="timeline-body"
        style={
          {
            "--track": `${axis.x(days)}px`,
            "--name-width": `${NAME_WIDTH}px`,
          } as CSSProperties
        }
      >
        <div className="timeline-row head">
          <span className="timeline-name">
            <span className="tabs">
              {(Object.keys(SCALES) as Scale[]).map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={name === scale}
                  onClick={() => {
                    localStorage.setItem(STORED, name);
                    setScale(name);
                  }}
                >
                  {SCALE_NAMES[name]}
                </button>
              ))}
            </span>
            <button type="button" className="quiet" onClick={() => scrollTo(axis.today)}>
              {tr("今天", "Today")}
            </button>
          </span>
          <div className="track">
            {marks.map((index) => (
              <span key={index} style={{ left: axis.x(index) }}>
                {markName(index)}
              </span>
            ))}
            <i className="today" style={{ left: axis.x(axis.today) }} />
          </div>
        </div>
        {groups.map((group) => (
          <section key={group.key}>
            {groupBy && (
              <h2 className="group">
                <GroupTitle group={group} field={groupBy} />
              </h2>
            )}
            {group.projects
              .toSorted((a, b) => Number(dated(b)) - Number(dated(a)))
              .map((project) => (
                <div key={project.id} className="timeline-row" data-project={project.key}>
                  <Link href={`/project/${project.key}`} className="timeline-name">
                    <StateIcon state={project.state} />
                    <span className="truncate">{project.name}</span>
                  </Link>
                  <Track project={project} axis={axis} />
                </div>
              ))}
          </section>
        ))}
      </div>
    </div>
  );
}

/** from、to 改一端，move 整条平移，add 给没有日期的项目定日期。 */
type Part = "from" | "to" | "move" | "add";
interface Drag {
  part: Part;
  /** 按下时在第几天，条的两端原在第几天。 */
  origin: number;
  from: number;
  to: number;
}

function Track({ project: listed, axis }: { project: Project; axis: Axis }) {
  /** 刚保存的结果。列表刷新前用它，条才不会先跳回原处。 */
  const [saved, setSaved] = useState<Project | null>(null);
  const project = saved && saved.version > listed.version ? saved : listed;
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  /** 拖动中的两端。 */
  const [draft, setDraft] = useState<{ from: number; to: number } | null>(null);
  const [pointed, setPointed] = useState<number | null>(null);
  const empty = !dated(project);
  const { from, to } = spanOf(project);
  const shown = draft ?? { from: axis.indexOf(from), to: axis.indexOf(to) };
  const name = (index: number) => shortDate(new Date(`${axis.day(index)}T00:00:00`));
  const ends = project.targetDate || project.endedAt;

  const dayAt = ({ clientX }: PointerEvent) =>
    Math.floor((clientX - (box.current?.getBoundingClientRect().left ?? 0)) / axis.x(1));
  const grab = (part: Part) => (event: PointerEvent) => {
    // 手指在这里用来滚动。
    if (event.button !== 0 || event.pointerType === "touch") return;
    event.stopPropagation();
    const origin = dayAt(event);
    drag.current =
      part === "add" ? { part, origin, from: origin, to: origin } : { part, origin, ...shown };
  };
  const move = (event: PointerEvent) => {
    const index = dayAt(event);
    if (empty) setPointed(index);
    const held = drag.current;
    if (!held) return;
    const by = index - held.origin;
    if (!by && !draft) return;
    // 动起来才接管指针，没动的仍是一次点击。
    if (!draft) box.current?.setPointerCapture(event.pointerId);
    if (held.part === "move") setDraft({ from: held.from + by, to: held.to + by });
    else if (held.part === "from") setDraft({ ...held, from: Math.min(held.from + by, held.to) });
    else if (held.part === "to") setDraft({ ...held, to: Math.max(held.to + by, held.from) });
    else setDraft({ from: Math.min(held.origin, index), to: Math.max(held.origin, index) });
  };
  const save = (change: Omit<OperationInput<"project.update">, "project" | "version">) =>
    attempt(async () => {
      const { id, version } = project;
      setSaved((await write("project.update", { project: id, version, ...change })).project);
    });
  const drop = async () => {
    const held = drag.current;
    drag.current = null;
    if (!held) return;
    if (held.part === "add") {
      const { from, to } = draft ?? held;
      await save({
        startDate: axis.day(from),
        ...(draft && { targetDate: axis.day(to) }),
      });
    } else if (draft) {
      await save({
        ...(held.part !== "to" && { startDate: axis.day(draft.from) }),
        ...((held.part === "to" || (held.part === "move" && project.targetDate)) && {
          targetDate: axis.day(draft.to),
        }),
      });
    }
    // 已经开始拖下一次的不打断。
    if (!drag.current) setDraft(null);
  };
  const cancel = () => {
    drag.current = null;
    setDraft(null);
  };
  return (
    // 日期也能在详情和属性菜单里用键盘改。
    <div
      ref={box}
      className={empty ? "track empty-track" : "track"}
      onPointerDown={empty ? grab("add") : undefined}
      onPointerMove={move}
      onPointerUp={() => void drop()}
      onPointerCancel={cancel}
      onPointerLeave={() => setPointed(null)}
    >
      <i className="today" style={{ left: axis.x(axis.today) }} />
      {empty && !draft && pointed !== null && (
        <span className="add-date" style={{ left: axis.x(pointed) }}>
          + {name(pointed)}
        </span>
      )}
      {(!empty || draft) && (
        <Link
          href={`/project/${project.key}`}
          draggable={false}
          className={ends || draft ? "span" : "span open"}
          style={{
            ...tint(project.color),
            left: axis.x(shown.from),
            width: Math.max(10, axis.x(shown.to - shown.from + 1)),
          }}
          title={`${name(shown.from)} – ${ends ? name(shown.to) : tr("未定", "TBD")}`}
          onPointerDown={grab("move")}
        >
          <span style={{ width: `${ratio(project) * 100}%` }} />
          {!empty && (
            <>
              <i className="grip" onPointerDown={grab("from")} />
              <i className="grip" onPointerDown={grab("to")} />
            </>
          )}
        </Link>
      )}
      {project.milestones.map(
        ({ id, name: title, targetDate }) =>
          targetDate && (
            <i
              key={id}
              className="diamond"
              style={{ left: axis.x(axis.indexOf(at(targetDate)) + 0.5) }}
              title={`${title} · ${shortDate(new Date(`${targetDate}T00:00:00`))}`}
            />
          ),
      )}
      {draft && (
        <span className="span-dates" style={{ left: axis.x(draft.to + 1) }}>
          {draft.from === draft.to ? name(draft.from) : `${name(draft.from)} – ${name(draft.to)}`}
        </span>
      )}
    </div>
  );
}
