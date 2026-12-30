import { Ellipsis, Plus, Settings } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Cycle, Filter, Team } from "../../../src/contract/index.ts";
import { useRead } from "../api.ts";
import { CycleDates, CycleIcon, Progress } from "../bits.tsx";
import { Browser, type Query } from "../browser.tsx";
import { canClose, closeCycle, createCycle, cyclePath, openCycleActions } from "../cycles.tsx";
import { DISPLAY } from "../display.tsx";
import { cycleName } from "../names.ts";
import { Empty, Failed, IconButton, PageHeader, Tabs } from "../ui.tsx";
import { TeamProjects } from "./projects.tsx";

const QUERY: Query = {
  filter: { all: [] },
  display: { ...DISPLAY, groupBy: { field: "phase" }, ended: "week" },
};

export function TeamPage({ team: key, tab }: { team: string; tab?: string | undefined }) {
  const { data: teams, error } = useRead("team.list", {});
  const team = teams?.find((t) => t.key === key);
  const scope = useMemo<Filter>(() => ({ field: "team", op: "in", values: [key] }), [key]);
  if (!team) return teams ? <Empty>没有这个团队</Empty> : <Failed error={error} />;
  const header = {
    title: (
      <Crumbs>
        <h1>{team.name}</h1>
        <Link href="/settings/teams" aria-label="团队设置" title="团队设置">
          <Settings />
        </Link>
      </Crumbs>
    ),
    tabs: (
      <Tabs
        label="团队"
        items={[
          { href: `/team/${key}`, name: "任务", exact: true },
          { href: `/team/${key}/cycles`, name: "周期" },
          { href: `/team/${key}/projects`, name: "项目" },
        ]}
      />
    ),
  };
  if (tab === "cycles") return <Cycles team={team} header={header} />;
  if (tab === "projects") return <TeamProjects team={team} {...header} />;
  return <Browser {...header} scope={scope} defaults={QUERY} />;
}

const Crumbs = ({ children }: { children: ReactNode }) => (
  <nav className="crumbs" aria-label="位置">
    {children}
  </nav>
);

function Cycles({ team, header }: { team: Team; header: { title: ReactNode; tabs: ReactNode } }) {
  const { data: cycles, error } = useRead("cycle.list", { team: team.id });
  // 当前和之后的按先后，已结束的从近到远。
  const open = cycles?.filter((c) => !c.closedAt) ?? [];
  const closed = cycles?.filter((c) => c.closedAt).toReversed() ?? [];
  return (
    <>
      <PageHeader
        {...header}
        actions={
          <button type="button" className="quiet" onClick={() => void createCycle(team.id)}>
            <Plus /> 新建周期
          </button>
        }
      />
      <Failed error={error} />
      {cycles?.length === 0 && <Empty>没有周期</Empty>}
      {[...open, ...closed].map((cycle) => (
        <div key={cycle.id} className="row cycle" data-cycle={cycle.number}>
          <CycleIcon cycle={cycle} />
          <Link href={cyclePath(cycle)} className="row-title truncate">
            {cycleName(cycle)}
          </Link>
          <span className="grow" />
          <CycleDates cycle={cycle} />
          <CycleProgress cycle={cycle} />
          <CycleActions cycle={cycle} />
        </div>
      ))}
    </>
  );
}

const CycleProgress = ({ cycle }: { cycle: Cycle }) => (
  <>
    <Progress {...cycle.completion} />
    <span className="ratio">
      {cycle.completion.done}/{cycle.completion.total}
    </span>
  </>
);

const CycleActions = ({ cycle, onDelete }: { cycle: Cycle; onDelete?: () => void }) =>
  cycle.closedAt ? (
    <span className="icon-gap" />
  ) : (
    <IconButton
      label={`${cycleName(cycle)}的操作`}
      onClick={(event) => openCycleActions(cycle, event.currentTarget, onDelete)}
    >
      <Ellipsis />
    </IconButton>
  );

export function CyclePage({ team, number }: { team: string; number: string }) {
  const { data: cycle, error } = useRead("cycle.get", { team, cycle: number });
  const { data: teams } = useRead("team.list", {});
  const id = cycle?.id;
  const scope = useMemo<Filter | undefined>(
    () => (id ? { field: "cycle", op: "in", values: [id] } : undefined),
    [id],
  );
  if (!cycle || !scope) return <Failed error={error} />;
  return (
    <Browser
      title={
        <Crumbs>
          <Link href={`/team/${team}/cycles`}>
            {teams?.find((t) => t.key === team)?.name ?? team}
          </Link>
          <h1>{cycleName(cycle)}</h1>
        </Crumbs>
      }
      actions={
        <div className="cycle">
          <CycleDates cycle={cycle} />
          <CycleProgress cycle={cycle} />
          {canClose(cycle) && (
            <button type="button" onClick={() => void closeCycle(cycle)}>
              结束周期
            </button>
          )}
          {!cycle.closedAt && (
            <CycleActions cycle={cycle} onDelete={() => navigate(`/team/${team}/cycles`)} />
          )}
        </div>
      }
      scope={scope}
      defaults={CYCLE_QUERY}
    />
  );
}
const CYCLE_QUERY: Query = {
  ...QUERY,
  display: { ...QUERY.display, ended: "all" },
};
