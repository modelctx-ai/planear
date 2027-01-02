import { Bot, User } from "lucide-react";
import type { Cycle, LabelRef, MemberRef, SessionRef } from "../../../src/contract/index.ts";
import { ago, isOverdue, shortDate } from "../lib/date.ts";
import { REGION, tr } from "../lib/i18n.ts";

export const CycleDates = ({ cycle }: { cycle: Cycle }) => (
  <span className={isOverdue(cycle) ? "dates late" : "dates"}>
    <Time at={cycle.startsOn} date /> – <Time at={cycle.endsOn} date />
  </span>
);

/** 没有设置的属性，比已设置的淡。 */
export const None = () => <span className="muted">{tr("无", "None")}</span>;

/** 人为圆形，Agent 为方形。working 写明正在做的会话，右下角多一个圆点。 */
export function Avatar({ member, working }: { member: MemberRef | null; working?: string }) {
  if (!member)
    return (
      <span className="avatar nobody" role="img" aria-label={tr("无经办人", "No assignee")}>
        <User />
      </span>
    );
  let hue = 0;
  for (const char of member.handle) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return (
    <span
      className={`avatar ${member.kind}${working ? " working" : ""}`}
      style={{ "--hue": hue } as React.CSSProperties}
      role="img"
      aria-label={member.name}
      title={working ?? `${member.name} @${member.handle}`}
    >
      {[...member.name][0]?.toUpperCase()}
    </span>
  );
}

/** 成员是人还是 Agent，只用在介绍成员的页面。别处靠头像形状区分。 */
export const KindTag = ({ member: { kind } }: { member: MemberRef }) => (
  <span className={`kind ${kind}`}>
    {kind === "agent" ? <Bot /> : <User />}
    {kind === "agent" ? "Agent" : tr("人", "Person")}
  </span>
);

/** @ 用的名字，与名称相同时不再写一遍。 */
export const Handle = ({ member: { handle, name } }: { member: MemberRef }) =>
  handle === name ? null : <span className="muted truncate">@{handle}</span>;

export const sessionLabel = ({ name, key }: SessionRef) => name ?? key.slice(0, 8);
/** 会话名已经以成员开头的，不再重复成员。 */
export function sessionName(by: SessionRef): string {
  const { kind, name, handle } = by.member;
  if (kind === "human") return name;
  const label = sessionLabel(by);
  const named = [name, handle].some((start) => label.startsWith(`${start}/`));
  return named ? label : `${name} / ${label}`;
}

const COLORS = ["#5b7fd6", "#4c9a6a", "#c08a2e", "#c25f5f", "#8a63c4", "#3f97a6", "#b3638f"];
/** 没有指定颜色的标签按编号取一个固定颜色。 */
export function labelColor({ id, color }: Pick<LabelRef, "id" | "color">): string {
  if (color) return color;
  let sum = 0;
  for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[sum % COLORS.length] as string;
}
export const Dot = ({ color }: { color: string }) => (
  <span className="dot" style={{ background: color }} aria-hidden />
);
export const LabelChip = ({ label }: { label: LabelRef }) => (
  <span className="chip" title={label.group ? `${label.group.name} / ${label.name}` : label.name}>
    <Dot color={labelColor(label)} />
    {label.name}
  </span>
);

export function Time({ at, date = false }: { at: string; date?: boolean }) {
  const time = new Date(date ? `${at}T00:00:00` : at);
  return (
    <time dateTime={at} title={date ? at : time.toLocaleString(REGION)}>
      {date ? shortDate(time) : ago(time)}
    </time>
  );
}

/** 环形进度。 */
export function Ring({ done, total }: { done: number; total: number }) {
  const length = 2 * Math.PI * 5;
  return (
    <svg className="ring" viewBox="0 0 14 14" aria-hidden>
      <circle cx="7" cy="7" r="5" />
      <circle
        className="filled"
        cx="7"
        cy="7"
        r="5"
        strokeDasharray={`${total ? (length * done) / total : 0} ${length}`}
        transform="rotate(-90 7 7)"
      />
    </svg>
  );
}

export function Progress({ done, total }: { done: number; total: number }) {
  return (
    <span
      className="progress"
      role="img"
      aria-label={tr(`完成 ${done}/${total}`, `${done} of ${total} done`)}
    >
      <span style={{ width: total ? `${(done / total) * 100}%` : 0 }} />
    </span>
  );
}
