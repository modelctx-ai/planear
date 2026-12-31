import { useMemo } from "react";
import type { Filter } from "../../../src/contract/index.ts";
import { EventFeed } from "../common/activity.tsx";
import { Browser, type Query } from "../issue/browser.tsx";
import { propertiesOf } from "../issue/display.tsx";
import { BY_PHASE, phaseScope, phaseTabs } from "../issue/scopes.ts";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { PageHeader, Tabs } from "../ui/page.tsx";

export function AllIssues({ tab }: { tab?: string | undefined }) {
  const scope = useMemo(() => phaseScope(tab), [tab]);
  return (
    <Browser
      title={<h1>{tr("所有任务", "All issues")}</h1>}
      tabs={<Tabs label={tr("所有任务", "All issues")} items={phaseTabs("/issues")} />}
      scope={scope}
      defaults={BY_PHASE}
    />
  );
}

const NESTED: Query = {
  ...BY_PHASE,
  display: {
    ...BY_PHASE.display,
    nested: true,
    properties: [...propertiesOf({ properties: null }), "project"] as NonNullable<
      Query["display"]["properties"]
    >,
  },
};
const ASSIGNED: Query = {
  ...NESTED,
  display: { ...NESTED.display, subGroupBy: { field: "priority" } },
};
const MY_TABS = [
  { path: "assigned", name: tr("指派给我", "Assigned"), field: "assignee" },
  { path: "created", name: tr("我创建的", "Created"), field: "creator" },
  { path: "following", name: tr("我关注的", "Subscribed"), field: "follower" },
  { path: "activity", name: tr("活动", "Activity"), field: null },
] as const;

export function MyIssues({ tab = "assigned" }: { tab?: string | undefined }) {
  const { data: me } = useRead("member.me", {});
  const { field } = MY_TABS.find((t) => t.path === tab) ?? MY_TABS[0];
  const scope = useMemo<Filter | null>(() => field && { field, op: "in", values: ["me"] }, [field]);
  const header = {
    title: <h1>{tr("我的任务", "My issues")}</h1>,
    tabs: (
      <Tabs
        label={tr("我的任务", "My issues")}
        items={MY_TABS.map(({ path, name }) => ({ href: `/my/${path}`, name }))}
      />
    ),
  };
  if (scope)
    return (
      <Browser {...header} scope={scope} defaults={field === "assignee" ? ASSIGNED : NESTED} />
    );
  return (
    <>
      <PageHeader {...header} />
      {me && <EventFeed member={me.id} />}
    </>
  );
}
