import { Coffee, SearchX, Settings, SquareUserRound } from "lucide-react";
import { Fragment, useMemo } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Filter } from "../../../src/contract/index.ts";
import { EventFeed } from "../common/activity.tsx";
import { Browser } from "../issue/browser.tsx";
import { BY_PHASE } from "../issue/scopes.ts";
import { HeldRow, useHeld } from "../issue/working.tsx";
import { useRead, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { UNFINISHED } from "../lib/names.ts";
import { memberPath } from "../lib/paths.ts";
import { Avatar, Handle, KindTag } from "../ui/bits.tsx";
import { IconButton, Inline } from "../ui/controls.tsx";
import { Crumbs, Empty, Loading, PageHeader, Tabs } from "../ui/page.tsx";

/** 某个成员的任务与全部操作。 */
export function MemberProfile({ handle, tab }: { handle: string; tab?: string | undefined }) {
  const { data: members, error } = useRead("member.list", {});
  const member = members?.find((m) => m.handle === handle);
  const id = member?.id;
  const held = useHeld()?.filter((issue) => issue.claim.session.member.id === id);
  const agent = member?.kind === "agent";
  const working = agent && !tab;
  const scope = useMemo<Filter | null>(
    () =>
      id && !working && tab !== "activity"
        ? { field: tab === "created" ? "creator" : "assignee", op: "in", values: [id] }
        : null,
    [id, tab, working],
  );
  if (!member)
    return members ? (
      <Empty icon={<SearchX />}>{tr("没有这个成员", "Member not found")}</Empty>
    ) : (
      <Loading error={error} page />
    );
  const base = `/member/${handle}`;
  const header = {
    title: (
      <Crumbs>
        <Link href="/members">{tr("成员", "Members")}</Link>
        <h1>{member.name}</h1>
        <KindTag member={member} />
        {agent && (
          <Inline
            label={tr("工作范围", "Scope of work")}
            placeholder={tr("工作范围", "Scope of work")}
            value={member.scope}
            save={(text) => write("member.update", { member: member.id, scope: text })}
          />
        )}
      </Crumbs>
    ),
    tabs: (
      <Tabs
        label={member.name}
        items={[
          ...(agent
            ? [
                { href: base, name: tr("正在做", "Working on"), exact: true, count: held?.length },
                { href: `${base}/assigned`, name: tr("指派", "Assigned") },
              ]
            : [{ href: base, name: tr("指派", "Assigned"), exact: true }]),
          { href: `${base}/created`, name: tr("创建", "Created") },
          { href: `${base}/activity`, name: tr("活动", "Activity") },
        ]}
      />
    ),
    actions: (
      <IconButton
        label={tr("成员设置", "Member settings")}
        onClick={() => navigate(memberPath(handle))}
      >
        <Settings />
      </IconButton>
    ),
  };
  if (scope) return <Browser {...header} scope={scope} defaults={BY_PHASE} />;
  return (
    <>
      <PageHeader {...header} />
      {working ? (
        <>
          <Loading error={null} done={held !== undefined} />
          {held?.length === 0 && (
            <Empty icon={<Coffee />}>{tr("没有会话在做", "No active sessions")}</Empty>
          )}
          {held?.map((issue) => (
            <HeldRow key={issue.id} issue={issue} />
          ))}
        </>
      ) : (
        <EventFeed member={member.id} />
      )}
    </>
  );
}

const KINDS = { agents: "agent", humans: "human" } as const;

/** 在用的成员、各自未结束的任务数，和会话正在做的任务。有会话的在前，停滞的最前。 */
export function Members({ kind }: { kind?: string | undefined }) {
  const held = useHeld();
  const { data: members, error } = useRead("member.list", {});
  const { data: teams } = useRead("team.list", {});
  const { data: open } = useRead("issue.groups", {
    filter: UNFINISHED,
    groupBy: { field: "assignee" },
  });
  const only = kind && KINDS[kind as keyof typeof KINDS];
  const rank = (id: string) => {
    const at = held?.findIndex((issue) => issue.claim.session.member.id === id) ?? -1;
    return at < 0 ? Number.POSITIVE_INFINITY : at;
  };
  const shown = members
    ?.filter((member) => !member.disabled && (!only || member.kind === only))
    .map((member) => ({ member, at: rank(member.id) }))
    .toSorted((a, b) => (a.at === b.at ? 0 : a.at - b.at));
  return (
    <>
      <PageHeader
        title={<h1>{tr("成员", "Members")}</h1>}
        tabs={
          <Tabs
            label={tr("成员", "Members")}
            items={[
              { href: "/members", name: tr("全部", "All"), exact: true },
              { href: "/members/agents", name: "Agent" },
              { href: "/members/humans", name: tr("人", "People") },
            ]}
          />
        }
        actions={
          <IconButton
            label={tr("管理成员", "Manage members")}
            onClick={() => navigate("/settings/members")}
          >
            <Settings />
          </IconButton>
        }
      />
      <Loading error={error} done={members !== undefined} />
      {shown?.map(({ member }) => {
        const count = open?.groups.find((group) => group.key === member.id)?.count ?? 0;
        return (
          <Fragment key={member.id}>
            <div className="row">
              <Avatar member={member} />
              <Link href={`/member/${member.handle}`} className="row-title truncate">
                {member.name}
              </Link>
              <KindTag member={member} />
              <Handle member={member} />
              <span className="grow" />
              <span className="row-labels">
                {teams
                  ?.filter((team) => team.members.some((m) => m.id === member.id))
                  .map((team) => (
                    <Link key={team.id} href={`/team/${team.key}`} className="chip">
                      {team.name}
                    </Link>
                  ))}
              </span>
              <span
                className="open-count"
                title={tr(`${count} 条未结束的任务`, plural(count, "open issue"))}
              >
                {count > 0 && (
                  <>
                    <SquareUserRound /> {count}
                  </>
                )}
              </span>
            </div>
            {held
              ?.filter((issue) => issue.claim.session.member.id === member.id)
              .map((issue) => (
                <HeldRow key={issue.id} issue={issue} />
              ))}
          </Fragment>
        );
      })}
    </>
  );
}
