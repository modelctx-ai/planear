import { type KeyboardEvent, type PointerEvent, useState } from "react";
import { Link } from "wouter";
import type { FilterCondition, Phase, ProgressChart } from "../../../src/contract/index.ts";
import { useRead } from "../lib/api.ts";
import { shortDate } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar, Dot, labelColor, Progress } from "../ui/bits.tsx";

const SERIES = {
  total: tr("总量", "Scope"),
  started: tr("已开始", "Started"),
  done: tr("已完成", "Completed"),
};
const PHASES: Record<keyof typeof SERIES, Phase[]> = {
  total: ["backlog", "todo", "in_progress", "in_review", "done"],
  started: ["in_progress", "in_review", "done"],
  done: ["done"],
};
const dayTime = (day: string) => Date.parse(day);
const dayText = (day: string) => shortDate(new Date(`${day}T00:00:00`));

/** 带筛选条件打开任务列表。 */
const listed = (base: string, condition: FilterCondition) =>
  `${base}?q=${encodeURIComponent(
    JSON.stringify({ filter: { all: [condition] }, display: { groupBy: { field: "phase" } } }),
  )}`;

/** 总量、已开始、已完成随日期的变化。base 为任务列表的地址，点数字打开对应的任务。 */
export function ProgressCurve({
  chart,
  base,
  pace = false,
}: {
  chart: ProgressChart;
  base: string;
  /** 画出从现在起均匀完成的目标线。 */
  pace?: boolean;
}) {
  const { days, startsOn, endsOn } = chart;
  const [picked, setPicked] = useState<number | null>(null);
  const last = days.at(-1);
  if (!last) return null;
  const shown = days[picked ?? days.length - 1] ?? last;
  const until = endsOn && endsOn > last.day ? endsOn : last.day;
  const [from, to] = [dayTime(days[0]?.day ?? startsOn), dayTime(until)];
  const top = Math.max(1, ...days.map((day) => day.total));
  const x = (day: string) => ((dayTime(day) - from) / (to - from)) * 100;
  const y = (value: number) => 100 - (value / top) * 100;
  const line = (name: keyof typeof SERIES) =>
    days.map((day) => `${x(day.day)},${y(day[name])}`).join(" ");

  const pick = (event: PointerEvent) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - left) / width) * 100;
    const near = days.map((day) => Math.abs(x(day.day) - at));
    setPicked(near.indexOf(Math.min(...near)));
  };
  const step = (event: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    setPicked(Math.min(days.length - 1, Math.max(0, (picked ?? days.length - 1) + by)));
  };
  return (
    <div className="curve">
      <div className="curve-numbers">
        {(Object.keys(SERIES) as (keyof typeof SERIES)[]).map((name) => (
          <Link
            key={name}
            href={listed(base, { field: "phase", op: "in", values: PHASES[name] })}
            className={name}
          >
            {SERIES[name]}
            <b>{shown[name]}</b>
          </Link>
        ))}
      </div>
      {/* 只有一天时画不出变化，只留数字。 */}
      {to > from && (
        <>
          <div
            className="curve-plot"
            role="slider"
            tabIndex={0}
            aria-label={tr("进度图", "Progress chart")}
            aria-valuemin={0}
            aria-valuemax={days.length - 1}
            aria-valuenow={picked ?? days.length - 1}
            aria-valuetext={`${dayText(shown.day)} ${shown.done}/${shown.started}/${shown.total}`}
            onPointerMove={pick}
            onPointerLeave={() => setPicked(null)}
            onBlur={() => setPicked(null)}
            onKeyDown={step}
          >
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
              <polygon
                className="done"
                points={`${x(days[0]?.day ?? last.day)},100 ${line("done")} ${x(last.day)},100`}
              />
              {pace && until > last.day && (
                <line
                  className="pace"
                  x1={x(last.day)}
                  y1={y(last.done)}
                  x2={x(until)}
                  y2={y(last.total)}
                />
              )}
              {!pace && endsOn && endsOn >= startsOn && (
                <line className="target" x1={x(endsOn)} y1="0" x2={x(endsOn)} y2="100" />
              )}
              {(["total", "started", "done"] as const).map((name) => (
                <polyline key={name} className={name} points={line(name)} />
              ))}
              {picked !== null && (
                <line className="cursor" x1={x(shown.day)} y1="0" x2={x(shown.day)} y2="100" />
              )}
            </svg>
            {(["total", "started", "done"] as const).map((name) => (
              <span
                key={name}
                className={`curve-end ${name}`}
                style={{ left: `${x(shown.day)}%`, top: `${y(shown[name])}%` }}
              />
            ))}
          </div>
          <div className="curve-days">
            {picked === null ? (
              <>
                <span>{dayText(days[0]?.day ?? startsOn)}</span>
                {until !== days[0]?.day && <span>{dayText(until)}</span>}
              </>
            ) : (
              <span
                style={{
                  marginLeft: `clamp(0px, calc(${x(shown.day)}% - 24px), calc(100% - 52px))`,
                }}
              >
                {dayText(shown.day)}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** 项目的进度图，下面按经办人或标签列出完成数。 */
export function ProjectProgress({ project }: { project: { id: string; key: string } }) {
  const { data: chart } = useRead("progress.chart", { project: project.id });
  const [by, setBy] = useState<"assignee" | "label">("assignee");
  if (!chart?.days.at(-1)?.total) return null;
  const base = `/project/${project.key}/issues`;
  const lines =
    by === "assignee"
      ? chart.assignees.map(({ member, completion }) => ({
          key: member?.id ?? "",
          mark: <Avatar member={member} />,
          name: member?.name ?? tr("无经办人", "No assignee"),
          condition: (member
            ? { field: "assignee", op: "in", values: [member.id] }
            : { field: "assignee", op: "empty" }) as FilterCondition,
          completion,
        }))
      : chart.labels.map(({ label, completion }) => ({
          key: label.id,
          mark: <Dot color={labelColor(label)} />,
          name: label.name,
          condition: { field: "label", op: "any", values: [label.id] } as FilterCondition,
          completion,
        }));
  return (
    <section className="values progress-card">
      <ProgressCurve chart={chart} base={base} />
      <div className="tabs">
        {(["assignee", "label"] as const).map((name) => (
          <button key={name} type="button" aria-pressed={name === by} onClick={() => setBy(name)}>
            {name === "assignee" ? tr("经办人", "Assignees") : tr("标签", "Labels")}
          </button>
        ))}
      </div>
      {lines.map(({ key, mark, name, condition, completion }) => (
        <Link key={key} href={listed(base, condition)} className="completion">
          {mark}
          <span className="grow truncate">{name}</span>
          <Progress {...completion} />
          <span className="ratio">
            {completion.done}/{completion.total}
          </span>
        </Link>
      ))}
    </section>
  );
}
