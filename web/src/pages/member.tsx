import { Settings, SquareUserRound } from "lucide-react";
import { useMemo } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Filter } from "../../../src/contract/index.ts";
import { EventFeed } from "../common/activity.tsx";
import { Browser } from "../issue/browser.tsx";
import { BY_PHASE } from "../issue/scopes.ts";
import { useRead } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { UNFINISHED } from "../lib/names.ts";
import { memberPath } from "../lib/paths.ts";
import { Avatar } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { Crumbs, Empty, Loading, PageHeader, Tabs } from "../ui/page.tsx";
import { Sessions } from "./traces.tsx";

/** 某个成员的任务与全部操作。 */
export function MemberProfile({ handle, tab }: { handle: string; tab?: string | undefined }) {
  const { data: members, error } = useRead("member.list", {});
  const member = members?.find((m) => m.handle === handle);
  const id = member?.id;
  const scope = useMemo<Filter | null>(
    () =>
      id && tab !== "activity" && tab !== "traces"
        ? { field: tab === "created" ? "creator" : "assignee", op: "in", values: [id] }
        : null,
    [id, tab],
  );
  if (!member)
    return members ? (
      <Empty>{tr("没有这个成员", "Member not found")}</Empty>
    ) : (
      <Loading error={error} page />
    );
  const base = `/member/${handle}`;
  const header = {
    title: (
      <Crumbs>
        <Link href="/members">{tr("成员", "Members")}</Link>
        <h1>{member.name}</h1>
      </Crumbs>
    ),
    tabs: (
      <Tabs
        label={member.name}
        items={[
          { href: base, name: tr("指派", "Assigned"), exact: true },
          { href: `${base}/created`, name: tr("创建", "Created") },
          { href: `${base}/activity`, name: tr("活动", "Activity") },
          ...(member.kind === "agent"
            ? [{ href: `${base}/traces`, name: tr("轨迹", "Traces") }]
            : []),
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
      {tab === "traces" ? <Sessions member={member.id} /> : <EventFeed member={member.id} />}
    </>
  );
}

/** 全部在用的成员与各自未结束的任务数。 */
export function Members() {
  const { data: members, error } = useRead("member.list", {});
  const { data: teams } = useRead("team.list", {});
  const { data: open } = useRead("issue.groups", {
    filter: UNFINISHED,
    groupBy: { field: "assignee" },
  });
  return (
    <>
      <PageHeader
        title={<h1>{tr("成员", "Members")}</h1>}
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
      {members
        ?.filter((member) => !member.disabled)
        .map((member) => {
          const count = open?.groups.find((group) => group.key === member.id)?.count ?? 0;
          return (
            <div key={member.id} className="row">
              <Avatar member={member} />
              <Link href={`/member/${member.handle}`} className="row-title truncate">
                {member.name}
              </Link>
              <span className="muted truncate">@{member.handle}</span>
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
          );
        })}
    </>
  );
}
