import { type CSSProperties, useLayoutEffect, useRef } from "react";
import { Link } from "wouter";
import type { Project } from "../../../src/contract/index.ts";
import { dateOf } from "../lib/date.ts";
import { REGION, tr } from "../lib/i18n.ts";
import { StateIcon } from "../ui/icons.tsx";
import { GroupTitle } from "./cells.tsx";
import type { ProjectField } from "./fields.tsx";
import { type Group, ratio } from "./query.ts";

const DAY = 86_400_000;
const DAY_WIDTH = 5;
/** 与 .timeline-name 的宽度一致。手机上让出位置给时间轴。 */
const NAME_WIDTH = innerWidth <= 480 ? 132 : 220;

/** 从开始日期（没有则为创建日期）到目标日期。没有目标日期的画到结束或今天，仍在进行的右侧不封口。 */
export function Timeline({ groups, groupBy }: { groups: Group[]; groupBy: ProjectField | null }) {
  const at = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00`);
  const today = at(dateOf(new Date()));
  const spanOf = (project: Project) => {
    const from = at(project.startDate ?? project.createdAt);
    const end = project.targetDate ?? project.endedAt;
    const to = end ? at(end) : today;
    return { from, to: Math.max(from, to) };
  };
  const spans = groups.flatMap((group) => group.projects.map(spanOf));
  const first = new Date(Math.min(today, ...spans.map((s) => s.from)));
  const last = new Date(Math.max(today, ...spans.map((s) => s.to)));
  const months: Date[] = [];
  const cursor = new Date(first.getFullYear(), first.getMonth(), 1);
  // 至少画满半年，日期都很近时也看得出先后。
  while (cursor <= last || months.length < 6) {
    months.push(new Date(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }
  const start = months[0]?.getTime() ?? today;
  const x = (time: number) => Math.round((time - start) / DAY) * DAY_WIDTH;
  const width = x(cursor.getTime());
  const box = useRef<HTMLDivElement>(null);
  // 打开时停在今天附近；所有项目都早已到期时停在最后一个的末尾，不留一屏空白。
  const anchor = Math.min(x(today), x(Math.max(...spans.map((s) => s.to))));
  useLayoutEffect(() => {
    if (box.current) box.current.scrollLeft = anchor + NAME_WIDTH - box.current.clientWidth * 0.6;
  }, [anchor]);
  return (
    <div className="timeline" ref={box}>
      <div
        className="timeline-body"
        style={{ "--track": `${width}px`, "--name-width": `${NAME_WIDTH}px` } as CSSProperties}
      >
        <div className="timeline-row head">
          <span className="timeline-name" />
          <div className="track">
            {months.map((month) => (
              <span key={month.getTime()} style={{ left: x(month.getTime()) }}>
                {month.toLocaleDateString(
                  REGION,
                  month.getMonth() === 0 ? { year: "numeric" } : { month: tr("long", "short") },
                )}
              </span>
            ))}
            <i className="today" style={{ left: x(today) }} />
          </div>
        </div>
        {groups.map((group) => (
          <section key={group.key}>
            {groupBy && (
              <h2 className="group">
                <GroupTitle group={group} field={groupBy} />
              </h2>
            )}
            {group.projects.map((project) => {
              const { from, to } = spanOf(project);
              return (
                <div key={project.id} className="timeline-row" data-project={project.key}>
                  <Link href={`/project/${project.key}`} className="timeline-name">
                    <StateIcon state={project.state} />
                    <span className="truncate">{project.name}</span>
                  </Link>
                  <div className="track">
                    <i className="today" style={{ left: x(today) }} />
                    <Link
                      href={`/project/${project.key}`}
                      className={project.targetDate || project.endedAt ? "span" : "span open"}
                      style={{ left: x(from), width: Math.max(DAY_WIDTH * 2, x(to) - x(from)) }}
                      title={tr(
                        `${dateOf(new Date(from))} 至 ${project.targetDate ?? (project.endedAt ? dateOf(new Date(project.endedAt)) : "未定")}`,
                        `${dateOf(new Date(from))} to ${project.targetDate ?? (project.endedAt ? dateOf(new Date(project.endedAt)) : "TBD")}`,
                      )}
                    >
                      <span style={{ width: `${ratio(project) * 100}%` }} />
                    </Link>
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
