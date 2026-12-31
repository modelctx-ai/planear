import { useMemo } from "react";
import type { Filter } from "../../../src/contract/index.ts";
import { Browser, type Query } from "../issue/browser.tsx";
import { DISPLAY } from "../issue/display.tsx";
import { tr } from "../lib/i18n.ts";
import { UNFINISHED } from "../lib/names.ts";
import { Tabs } from "../ui/page.tsx";

const ALL: Query = {
  filter: { all: [UNFINISHED] },
  display: { ...DISPLAY, groupBy: { field: "phase" } },
};
export const AllIssues = () => (
  <Browser title={<h1>{tr("所有任务", "All issues")}</h1>} defaults={ALL} />
);

const MINE: Query = {
  filter: { all: [] },
  display: { ...DISPLAY, groupBy: { field: "phase" }, ended: "week" },
};
const MY_TABS = [
  { path: "assigned", name: tr("指派给我", "Assigned"), field: "assignee" },
  { path: "created", name: tr("我创建的", "Created"), field: "creator" },
  { path: "following", name: tr("我关注的", "Subscribed"), field: "follower" },
] as const;

export function MyIssues({ tab = "assigned" }: { tab?: string | undefined }) {
  const field = MY_TABS.find((t) => t.path === tab)?.field ?? "assignee";
  const scope = useMemo<Filter>(() => ({ field, op: "in", values: ["me"] }), [field]);
  return (
    <Browser
      title={<h1>{tr("我的任务", "My issues")}</h1>}
      tabs={
        <Tabs
          label={tr("我的任务", "My issues")}
          items={MY_TABS.map(({ path, name }) => ({ href: `/my/${path}`, name }))}
        />
      }
      scope={scope}
      defaults={MINE}
    />
  );
}
