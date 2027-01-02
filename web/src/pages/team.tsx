import {
  Box,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Plus,
  RefreshCw,
  UsersRound,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Cycle, Filter, Project, Team } from "../../../src/contract/index.ts";
import { memberItems } from "../common/choices.tsx";
import { FavoriteButton } from "../common/favorites.tsx";
import { ProgressCurve } from "../common/progress-chart.tsx";
import { Browser, type Query } from "../issue/browser.tsx";
import { BY_PHASE, phaseScope, phaseTabs } from "../issue/scopes.ts";
import { useRead, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { cycleName } from "../lib/names.ts";
import { cyclePath } from "../lib/paths.ts";
import { ProjectBrowser } from "../project/browser.tsx";
import { DEFAULT_DISPLAY, NO_FILTER, type ProjectQuery } from "../project/query.ts";
import { createTeam } from "../team/create.tsx";
import { canClose, closeCycle, createCycle, cycleActions } from "../team/cycles.tsx";
import { TeamTabs, TeamTitle } from "../team/header.tsx";
import { Avatar, CycleDates, KindTag, Progress } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { CycleIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { attempt, type Menu, openMenu, showMenu } from "../ui/overlay.tsx";
import { Crumbs, Empty, Loading, PageHeader, Tabs } from "../ui/page.tsx";

function TeamProjects({ team, title, tabs }: Section) {
  const [query, setQuery] = useState<ProjectQuery>({
    filter: NO_FILTER,
    display: DEFAULT_DISPLAY,
  });
  return <ProjectBrowser title={title} tabs={tabs} query={query} setQuery={setQuery} team={team} />;
}

export function TeamPage({ team: key, tab }: { team: string; tab?: string | undefined }) {
  const { data: teams, error } = useRead("team.list", {});
  const team = teams?.find((t) => t.key === key);
  const scope = useMemo<Filter>(() => {
    const own: Filter = { field: "team", op: "in", values: [key] };
    const phase = phaseScope(tab);
    return phase ? { all: [own, phase] } : own;
  }, [key, tab]);
  if (!team)
    return teams ? (
      <Empty>{tr("没有这个团队", "Team not found")}</Empty>
    ) : (
      <Loading error={error} page />
    );
  const title = <TeamTitle team={team} />;
  const tabs = <TeamTabs team={team} />;
  if (tab === "cycles") return <Cycles team={team} title={title} tabs={tabs} />;
  if (tab === "projects") return <TeamProjects team={team} title={title} tabs={tabs} />;
  if (tab === "members") return <TeamMembers team={team} title={title} tabs={tabs} />;
  return (
    <Browser
      title={title}
      tabs={
        <>
          {tabs}
          <i className="tabs-divider" />
          <Tabs label={tr("任务", "Issues")} items={phaseTabs(`/team/${key}`)} />
        </>
      }
      scope={scope}
      defaults={BY_PHASE}
    />
  );
}

interface Section {
  team: Team;
  title: ReactNode;
  tabs: ReactNode;
}

function TeamMembers({ team, title, tabs }: Section) {
  const update = (change: { addMembers?: string[]; removeMembers?: string[] }) =>
    attempt(() => write("team.update", { team: team.id, ...change }));
  const add = async (): Promise<Menu> => {
    const inside = new Set(team.members.map(({ id }) => id));
    const items = await memberItems(undefined, (id) => id && void update({ addMembers: [id] }));
    return {
      placeholder: tr("添加成员", "Add member"),
      items: items.filter(({ key }) => key && !inside.has(key)),
    };
  };
  return (
    <>
      <PageHeader
        title={title}
        tabs={tabs}
        actions={
          <button
            type="button"
            className="quiet"
            onClick={(event) => void showMenu(add(), event.currentTarget)}
          >
            <Plus /> {tr("添加成员", "Add member")}
          </button>
        }
      />
      {team.members.map((member) => (
        <div key={member.id} className="row">
          <Avatar member={member} />
          <Link href={`/member/${member.handle}`} className="row-title truncate">
            {member.name}
          </Link>
          <KindTag member={member} />
          <span className="muted truncate">@{member.handle}</span>
          <span className="grow" />
          <IconButton
            label={tr(`移出${member.name}`, `Remove ${member.name}`)}
            onClick={() => void update({ removeMembers: [member.id] })}
          >
            <X />
          </IconButton>
        </div>
      ))}
    </>
  );
}

function Cycles({ team, title, tabs }: Section) {
  const { data: cycles, error } = useRead("cycle.list", { team: team.id });
  return (
    <>
      <PageHeader
        title={title}
        tabs={tabs}
        actions={
          <button type="button" className="quiet" onClick={() => void createCycle(team.id)}>
            <Plus /> {tr("新建周期", "New cycle")}
          </button>
        }
      />
      <Loading error={error} done={cycles !== undefined} />
      {cycles?.length === 0 && (
        <Empty
          icon={<RefreshCw />}
          action={{ name: tr("新建周期", "New cycle"), run: () => createCycle(team.id) }}
        >
          {tr("没有周期", "No cycles")}
        </Empty>
      )}
      {cycles?.toReversed().map((cycle) => (
        <Fragment key={cycle.id}>
          <div className="row cycle" data-cycle={cycle.number}>
            <CycleIcon cycle={cycle} />
            <Link href={cyclePath(cycle)} className="row-title truncate">
              {cycleName(cycle)}
            </Link>
            <span className="grow" />
            <CycleDates cycle={cycle} />
            <CycleProgress cycle={cycle} />
            <CycleActions cycle={cycle} />
          </div>
          {cycle.state === "current" && <CycleCurve cycle={cycle} />}
        </Fragment>
      ))}
    </>
  );
}

function CycleCurve({ cycle }: { cycle: Cycle }) {
  const { data: chart } = useRead("progress.chart", { cycle: cycle.id });
  if (!chart?.days.at(-1)?.total) return null;
  return <ProgressCurve chart={chart} base={cyclePath(cycle)} pace={!cycle.closedAt} />;
}

const CycleProgress = ({ cycle }: { cycle: Cycle }) => (
  <>
    <Progress {...cycle.completion} />
    <span className="ratio">
      {cycle.completion.done}/{cycle.completion.total}
    </span>
  </>
);

const CycleActions = ({ cycle }: { cycle: Cycle }) =>
  cycle.closedAt ? (
    <span className="icon-gap" />
  ) : (
    <IconButton
      label={tr(`${cycleName(cycle)}的操作`, `${cycleName(cycle)} actions`)}
      onClick={(event) =>
        openMenu({
          anchor: event.currentTarget,
          placeholder: cycleName(cycle),
          items: cycleActions(cycle),
        })
      }
    >
      <Ellipsis />
    </IconButton>
  );

export function CyclePage({ team, number }: { team: string; number: string }) {
  const { data: cycle, error } = useRead("cycle.get", { team, cycle: number });
  const { data: teams } = useRead("team.list", {});
  const { data: cycles } = useRead("cycle.list", { team });
  const id = cycle?.id;
  const scope = useMemo<Filter | undefined>(
    () => (id ? { field: "cycle", op: "in", values: [id] } : undefined),
    [id],
  );
  if (!cycle || !scope) return <Loading error={error} page />;
  const index = cycles?.findIndex((c) => c.id === cycle.id) ?? -1;
  const [previous, next] = [cycles?.[index - 1], cycles?.[index + 1]];
  return (
    <Browser
      panel={<CycleCurve cycle={cycle} />}
      more={() => cycleActions(cycle, () => navigate(`/team/${team}/cycles`))}
      title={
        <Crumbs>
          <Link href={`/team/${team}/cycles`}>
            {teams?.find((t) => t.key === team)?.name ?? team}
          </Link>
          <h1>{cycleName(cycle)}</h1>
          <FavoriteButton kind="cycle" id={cycle.id} />
        </Crumbs>
      }
      actions={
        <div className="cycle">
          <IconButton
            label={tr("上一个周期", "Previous cycle")}
            disabled={!previous}
            onClick={() => previous && navigate(cyclePath(previous))}
          >
            <ChevronLeft />
          </IconButton>
          <IconButton
            label={tr("下一个周期", "Next cycle")}
            disabled={!next}
            onClick={() => next && navigate(cyclePath(next))}
          >
            <ChevronRight />
          </IconButton>
          <CycleDates cycle={cycle} />
          <CycleProgress cycle={cycle} />
          {canClose(cycle) && (
            <button type="button" onClick={() => void closeCycle(cycle)}>
              {tr("结束周期", "Complete cycle")}
            </button>
          )}
        </div>
      }
      scope={scope}
      defaults={CYCLE_QUERY}
    />
  );
}
const CYCLE_QUERY: Query = {
  ...BY_PHASE,
  display: { ...BY_PHASE.display, ended: "all" },
};

function ActiveProjects({ projects }: { projects: Project[] }) {
  const { length } = projects.filter(({ state }) => state === "active");
  if (!length) return null;
  return (
    <span
      className="open-count"
      title={tr(`${length} 个进行中的项目`, plural(length, "active project"))}
    >
      <Box /> {length}
    </span>
  );
}

/** 全部团队。加入后出现在自己的侧栏。 */
export function Teams() {
  const { data: teams, error } = useRead("team.list", {});
  const { data: me } = useRead("member.me", {});
  const { data: projects = [] } = useRead("project.list", {});
  const create = () => createTeam((team) => navigate(`/team/${team.key}`));
  return (
    <>
      <PageHeader
        title={<h1>{tr("团队", "Teams")}</h1>}
        actions={
          <button type="button" className="quiet" onClick={create}>
            <Plus /> {tr("新建团队", "New team")}
          </button>
        }
      />
      <Loading error={error} done={teams !== undefined} />
      {teams?.length === 0 && (
        <Empty icon={<UsersRound />} action={{ name: tr("新建团队", "New team"), run: create }}>
          {tr("没有团队", "No teams")}
        </Empty>
      )}
      {teams?.map((team) => {
        const joined = me && team.members.some((m) => m.id === me.id);
        return (
          <div key={team.id} className="row">
            <ObjectIcon kind="team" of={team} />
            <Link href={`/team/${team.key}`} className="row-title truncate">
              {team.name}
            </Link>
            <span className="project-key">{team.key}</span>
            <span className="grow" />
            <ActiveProjects projects={projects.filter((project) => project.team?.id === team.id)} />
            <span className="avatars">
              {team.members.slice(0, 5).map((member) => (
                <Avatar key={member.id} member={member} />
              ))}
              {team.members.length > 5 && <span className="muted">+{team.members.length - 5}</span>}
            </span>
            {me && (
              <button
                type="button"
                className="join"
                onClick={() =>
                  void attempt(() =>
                    write("team.update", {
                      team: team.id,
                      ...(joined ? { removeMembers: [me.id] } : { addMembers: [me.id] }),
                    }),
                  )
                }
              >
                {joined ? tr("离开", "Leave") : tr("加入", "Join")}
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}
