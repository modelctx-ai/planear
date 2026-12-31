import { Ellipsis, Plus, Settings } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Cycle, Filter, Team } from "../../../src/contract/index.ts";
import { Browser, type Query } from "../issue/browser.tsx";
import { DISPLAY } from "../issue/display.tsx";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName } from "../lib/names.ts";
import { cyclePath } from "../lib/paths.ts";
import { ProjectBrowser } from "../project/browser.tsx";
import { DEFAULT_DISPLAY, NO_FILTER, type ProjectQuery } from "../project/query.ts";
import { canClose, closeCycle, createCycle, openCycleActions } from "../team/cycles.tsx";
import { CycleDates, Progress } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { CycleIcon } from "../ui/icons.tsx";
import { Crumbs, Empty, Failed, PageHeader, Tabs } from "../ui/page.tsx";

function TeamProjects({ team, ...header }: { team: Team; title: ReactNode; tabs: ReactNode }) {
  const [query, setQuery] = useState<ProjectQuery>({
    filter: NO_FILTER,
    display: DEFAULT_DISPLAY,
  });
  return <ProjectBrowser {...header} query={query} setQuery={setQuery} team={team} />;
}

const QUERY: Query = {
  filter: { all: [] },
  display: { ...DISPLAY, groupBy: { field: "phase" }, ended: "week" },
};

export function TeamPage({ team: key, tab }: { team: string; tab?: string | undefined }) {
  const { data: teams, error } = useRead("team.list", {});
  const team = teams?.find((t) => t.key === key);
  const scope = useMemo<Filter>(() => ({ field: "team", op: "in", values: [key] }), [key]);
  if (!team)
    return teams ? <Empty>{tr("没有这个团队", "Team not found")}</Empty> : <Failed error={error} />;
  const header = {
    title: (
      <Crumbs>
        <h1>{team.name}</h1>
        <Link
          className="crumb-settings"
          href="/settings/teams"
          aria-label={tr("团队设置", "Team settings")}
          title={tr("团队设置", "Team settings")}
        >
          <Settings />
        </Link>
      </Crumbs>
    ),
    tabs: (
      <Tabs
        label={tr("团队", "Team")}
        items={[
          { href: `/team/${key}`, name: tr("任务", "Issues"), exact: true },
          { href: `/team/${key}/cycles`, name: tr("周期", "Cycles") },
          { href: `/team/${key}/projects`, name: tr("项目", "Projects") },
        ]}
      />
    ),
  };
  if (tab === "cycles") return <Cycles team={team} header={header} />;
  if (tab === "projects") return <TeamProjects team={team} {...header} />;
  return <Browser {...header} scope={scope} defaults={QUERY} />;
}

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
            <Plus /> {tr("新建周期", "New cycle")}
          </button>
        }
      />
      <Failed error={error} />
      {cycles?.length === 0 && <Empty>{tr("没有周期", "No cycles")}</Empty>}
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
      label={tr(`${cycleName(cycle)}的操作`, `${cycleName(cycle)} actions`)}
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
              {tr("结束周期", "Complete cycle")}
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
