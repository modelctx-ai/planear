import {
  Ban,
  CircleAlert,
  CircleArrowDown,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CirclePause,
  Hourglass,
  Paperclip,
  SignalHigh,
  SignalLow,
  SignalMedium,
  Siren,
  Users,
} from "lucide-react";
import { useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type {
  Blocker,
  Cycle,
  Issue,
  LabelRef,
  MemberRef,
  Phase,
  Priority,
  ProjectHealth,
  ProjectState,
  SessionRef,
  TeamRef,
} from "../../src/contract/index.ts";
import { useRead } from "./api.ts";
import { list, REGION, tr } from "./i18n.ts";
import { HEALTH, PHASES, PRIORITIES, PROJECT_STATES, UNMET } from "./names.ts";
import { openMenu } from "./ui.tsx";

export function PhaseIcon({ phase, title = PHASES[phase] }: { phase: Phase; title?: string }) {
  const progress = { backlog: 0, todo: 0, in_progress: 0.5, in_review: 0.8, done: 1, canceled: 1 };
  const length = 2 * Math.PI * 1.9;
  return (
    <svg className={`phase ${phase}`} viewBox="0 0 14 14" role="img" aria-label={title}>
      <title>{title}</title>
      {phase === "done" || phase === "canceled" ? (
        <>
          <circle cx="7" cy="7" r="6.5" fill="currentColor" />
          <path
            className="mark"
            d={phase === "done" ? "M4.2 7.2 6.2 9.2 10 5.2" : "M5 5l4 4M9 5l-4 4"}
          />
        </>
      ) : (
        <>
          <circle
            cx="7"
            cy="7"
            r="5.75"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray={phase === "backlog" ? "1.6 2" : undefined}
          />
          {progress[phase] > 0 && (
            <circle
              cx="7"
              cy="7"
              r="1.9"
              fill="none"
              stroke="currentColor"
              strokeWidth="3.8"
              strokeDasharray={`${length * progress[phase]} ${length}`}
              transform="rotate(-90 7 7)"
            />
          )}
        </>
      )}
    </svg>
  );
}

const STATE_PHASES = {
  planned: "backlog",
  active: "in_progress",
  completed: "done",
  canceled: "canceled",
} as const;
export const StateIcon = ({ state }: { state: ProjectState }) =>
  state === "paused" ? (
    <CirclePause className="phase" role="img" aria-label={PROJECT_STATES.paused} />
  ) : (
    <PhaseIcon phase={STATE_PHASES[state]} title={PROJECT_STATES[state]} />
  );

const CYCLE_PHASES = { closed: "done", current: "in_progress", upcoming: "backlog" } as const;
const CYCLE_STATES = {
  closed: tr("已结束", "Completed"),
  current: tr("当前周期", "Current cycle"),
  upcoming: tr("未开始", "Upcoming"),
};
export const CycleIcon = ({ cycle }: { cycle: Cycle }) => (
  <PhaseIcon phase={CYCLE_PHASES[cycle.state]} title={CYCLE_STATES[cycle.state]} />
);
/** 过了结束日期还没有人结束。 */
export const isOverdue = (cycle: Cycle) => !cycle.closedAt && cycle.endsOn < today();
export const CycleDates = ({ cycle }: { cycle: Cycle }) => (
  <span className={isOverdue(cycle) ? "dates late" : "dates"}>
    <Time at={cycle.startsOn} date /> – <Time at={cycle.endsOn} date />
  </span>
);

export const TeamIcon = ({ team }: { team: TeamRef | null }) =>
  team ? (
    <span className="project-key" role="img" aria-label={team.name} title={team.name}>
      {team.key.slice(0, 3)}
    </span>
  ) : (
    <Users className="muted" role="img" aria-label={tr("无团队", "No team")} />
  );

const HEALTH_ICONS = { on_track: CircleCheck, at_risk: CircleAlert, off_track: CircleArrowDown };
export function HealthIcon({ health }: { health: ProjectHealth | null }) {
  const Icon = health ? HEALTH_ICONS[health] : CircleDashed;
  const title = health ? HEALTH[health] : tr("未填写健康度", "No health set");
  return (
    <span className={`health ${health ?? "none"}`} role="img" aria-label={title} title={title}>
      <Icon />
    </span>
  );
}

const PRIORITY_ICONS = {
  urgent: Siren,
  high: SignalHigh,
  normal: SignalMedium,
  low: SignalLow,
} as const;
export function PriorityIcon({ priority }: { priority: Priority }) {
  const title = PRIORITIES[priority];
  if (priority === "none") {
    return (
      <span className="priority none" role="img" aria-label={title} title={title}>
        ···
      </span>
    );
  }
  const Icon = PRIORITY_ICONS[priority];
  return (
    <span className={`priority ${priority}`} role="img" aria-label={title} title={title}>
      <Icon />
    </span>
  );
}

/** 人为圆形，Agent 为方形。 */
export function Avatar({ member }: { member: MemberRef | null }) {
  if (!member)
    return <span className="avatar nobody" role="img" aria-label={tr("无经办人", "No assignee")} />;
  let hue = 0;
  for (const char of member.handle) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return (
    <span
      className={`avatar ${member.kind}`}
      style={{ "--hue": hue } as React.CSSProperties}
      role="img"
      aria-label={member.name}
      title={`${member.name} @${member.handle}`}
    >
      {[...member.name][0]?.toUpperCase()}
    </span>
  );
}

export const sessionLabel = ({ name, key }: SessionRef) => name ?? key.slice(0, 8);
export const sessionName = (by: SessionRef) =>
  by.member.kind === "human" ? by.member.name : `${by.member.name} / ${sessionLabel(by)}`;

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

/** 需要注意的事实，没有则不占位置。 */
export function Signals({ issue }: { issue: Issue }) {
  const from = issue.awaitingAnswerFrom;
  const waiting = from.length
    ? tr(
        `等待 ${list(from.map((m) => m.name))} 答复`,
        `Waiting for an answer from ${list(from.map((m) => m.name))}`,
      )
    : tr("等待答复", "Awaiting answer");
  return (
    <>
      {issue.openQuestions > 0 && (
        <span className="signal" role="img" aria-label={waiting} title={waiting}>
          <CircleHelp />
          {from.map((member) => (
            <Avatar key={member.id} member={member} />
          ))}
        </span>
      )}
      {issue.blockedBy.length > 0 && <BlockedBy blockers={issue.blockedBy} />}
      {issue.stalled && (
        <span
          className="signal"
          role="img"
          aria-label={tr("停滞", "Stalled")}
          title={tr("停滞", "Stalled")}
        >
          <Hourglass />
        </span>
      )}
    </>
  );
}

/** 卡住它的任务和在做的人。不止一条时点开列出。 */
function BlockedBy({ blockers }: { blockers: Blocker[] }) {
  const [first] = blockers;
  if (!first) return null;
  const who = ({ session, assignee }: Blocker) => session?.member ?? assignee;
  const content = (
    <>
      <Ban /> {first.identifier} {blockers.length > 1 && `+${blockers.length - 1}`}
      <Avatar member={who(first)} />
    </>
  );
  const props = {
    className: "signal urgent",
    "aria-label": tr(
      `被 ${list(blockers.map((b) => b.identifier))} 阻塞`,
      `Blocked by ${list(blockers.map((b) => b.identifier))}`,
    ),
    title: blockers
      .map((b) => {
        const by = b.session ? sessionName(b.session) : b.assignee?.name;
        return [`${b.identifier} ${b.title}`, UNMET[b.reason], by].filter(Boolean).join(" · ");
      })
      .join("\n"),
  };
  if (blockers.length === 1) {
    return (
      <Link href={`/issue/${first.identifier}`} draggable={false} {...props}>
        {content}
      </Link>
    );
  }
  const open = (anchor: Element) =>
    openMenu({
      anchor,
      placeholder: tr("被阻塞", "Blocked"),
      items: blockers.map((b) => ({
        key: b.id,
        label: `${b.identifier} ${b.title}`,
        icon: <PhaseIcon phase={b.phase} />,
        end: <Avatar member={who(b)} />,
        run: () => navigate(`/issue/${b.identifier}`),
      })),
    });
  return (
    <button type="button" onClick={(event) => open(event.currentTarget)} {...props}>
      {content}
    </button>
  );
}

export function Time({ at, date = false }: { at: string; date?: boolean }) {
  const time = new Date(date ? `${at}T00:00:00` : at);
  return (
    <time dateTime={at} title={date ? at : time.toLocaleString(REGION)}>
      {date ? shortDate(time) : ago(time)}
    </time>
  );
}
export const shortDate = (time: Date) =>
  time.toLocaleDateString(REGION, {
    ...(time.getFullYear() !== new Date().getFullYear() && { year: "numeric" }),
    month: tr("long", "short"),
    day: "numeric",
  });
function ago(time: Date): string {
  const minutes = Math.floor((Date.now() - time.getTime()) / 60_000);
  if (minutes < 1) return tr("刚刚", "now");
  if (minutes < 60) return tr(`${minutes} 分钟`, `${minutes}m`);
  if (minutes < 24 * 60)
    return tr(`${Math.floor(minutes / 60)} 小时`, `${Math.floor(minutes / 60)}h`);
  if (minutes < 7 * 24 * 60)
    return tr(`${Math.floor(minutes / 60 / 24)} 天`, `${Math.floor(minutes / 60 / 24)}d`);
  return shortDate(time);
}

/** 浏览器所在时区的日期，如 2026-01-05。 */
export const dateOf = (time: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}`;
};
export const today = () => dateOf(new Date());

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

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
}

/** 正文中的 Issue 编号变成链接。只认已有项目的短码，UTF-8 这类文字不受影响。 */
const linkIssues = (keys: ReadonlySet<string>) => () => (tree: MdNode) => {
  const visit = (node: MdNode) => {
    if (!node.children || node.type === "link") return;
    node.children = node.children.flatMap((child) => {
      if (child.type !== "text" || !child.value) {
        visit(child);
        return [child];
      }
      return child.value.split(/(\b[A-Z][A-Z0-9]{0,9}-\d+\b)/).flatMap((value, index) => {
        if (!value) return [];
        const text = { type: "text", value };
        const linked = index % 2 === 1 && keys.has(value.slice(0, value.lastIndexOf("-")));
        return [linked ? { type: "link", url: `/issue/${value}`, children: [text] } : text];
      });
    });
  };
  visit(tree);
};

const components: Components = {
  a: ({ href = "", children }) =>
    href.startsWith("/issue/") ? (
      <Link href={href}>{children}</Link>
    ) : (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        {...(href.startsWith("/files/") && { className: "file" })}
      >
        {href.startsWith("/files/") && <Paperclip />}
        {children}
      </a>
    ),
  /** 点开看原图。上传完成前没有地址，只显示文字。 */
  img: ({ src, alt }) =>
    src ? (
      <a href={String(src)} target="_blank" rel="noreferrer">
        <img src={String(src)} alt={alt ?? ""} loading="lazy" />
      </a>
    ) : (
      <span className="muted">{alt}</span>
    ),
};

export function Markdown({ text }: { text: string }) {
  const { data: projects } = useRead("project.list", {});
  const plugins = useMemo(
    () => [remarkGfm, linkIssues(new Set(projects?.map((p) => p.key)))],
    [projects],
  );
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
