import {
  CircleAlert,
  CircleArrowDown,
  CircleCheck,
  CircleMinus,
  CirclePause,
  Users,
} from "lucide-react";
import type {
  Cycle,
  Phase,
  Priority,
  ProjectHealth,
  ProjectState,
  TeamRef,
} from "../../../src/contract/index.ts";
import { tr } from "../lib/i18n.ts";
import { HEALTH, PHASES, PRIORITIES, PROJECT_STATES } from "../lib/names.ts";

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
  const Icon = health ? HEALTH_ICONS[health] : CircleMinus;
  const title = health ? HEALTH[health] : tr("未填写健康度", "No health set");
  return (
    <span className={`health ${health ?? "none"}`} role="img" aria-label={title} title={title}>
      <Icon />
    </span>
  );
}

const BARS = { high: 3, normal: 2, low: 1 } as const;
/** 三格信号表示高低，未点亮的格子留淡影。紧急为实心方块。 */
export function PriorityIcon({ priority }: { priority: Priority }) {
  const title = PRIORITIES[priority];
  return (
    <span className={`priority ${priority}`} role="img" aria-label={title} title={title}>
      <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden>
        {priority === "urgent" ? (
          <path
            fillRule="evenodd"
            d="M4 1h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V4a3 3 0 0 1 3-3Zm3 3 .3 5h1.4L9 4H7Zm1 6.2a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z"
          />
        ) : (
          [0, 1, 2].map((bar) =>
            priority === "none" ? (
              <rect key={bar} x={1.5 + bar * 5} y={7.25} width={3} height={1.5} rx={0.75} />
            ) : (
              <rect
                key={bar}
                x={1.5 + bar * 5}
                y={8 - bar * 3}
                width={3}
                height={6 + bar * 3}
                rx={1}
                opacity={bar < BARS[priority] ? 1 : 0.3}
              />
            ),
          )
        )}
      </svg>
    </span>
  );
}
