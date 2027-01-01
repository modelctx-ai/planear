import { Settings } from "lucide-react";
import { Link } from "wouter";
import type { Filter, Team } from "../../../src/contract/index.ts";
import { FavoriteButton } from "../common/favorites.tsx";
import { viewMenu } from "../common/views.tsx";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { type Anchor, showMenu } from "../ui/overlay.tsx";
import { Crumbs, Tabs } from "../ui/page.tsx";

export const TeamTitle = ({ team }: { team: Team }) => (
  <Crumbs>
    <Link href="/teams">{tr("团队", "Teams")}</Link>
    <h1>
      <ObjectIcon kind="team" of={team} />
      {team.name}
    </h1>
    <FavoriteButton kind="team" id={team.id} />
    <Link
      className="crumb-settings"
      href="/settings/teams"
      aria-label={tr("团队设置", "Team settings")}
      title={tr("团队设置", "Team settings")}
    >
      <Settings />
    </Link>
  </Crumbs>
);

/** 视图限定在哪一个团队：最外层或其下一层「且」里只选了一个团队的条件。 */
function teamOf(filter: Filter, depth = 0): string | undefined {
  if ("all" in filter)
    return depth < 2
      ? filter.all.map((part) => teamOf(part, depth + 1)).find((id) => id !== undefined)
      : undefined;
  if (!("field" in filter) || filter.field !== "team" || filter.op !== "in") return undefined;
  return filter.values.length === 1 ? filter.values[0] : undefined;
}

export function TeamTabs({ team }: { team: Team }) {
  const base = `/team/${team.key}`;
  const pathOf = (id: string) => `${base}/view/${id}`;
  const { data: views = [] } = useRead("view.list", {});
  const own = views.filter((view) => [team.id, team.key].includes(teamOf(view.filter) ?? ""));
  return (
    <Tabs
      label={team.name}
      items={[
        {
          href: `${base}/active`,
          also: [base, `${base}/backlog`],
          name: tr("任务", "Issues"),
        },
        { href: `${base}/cycles`, name: tr("周期", "Cycles") },
        { href: `${base}/projects`, name: tr("项目", "Projects") },
        { href: `${base}/members`, name: tr("成员", "Members") },
        ...own.map((view) => ({
          href: pathOf(view.id),
          name: view.name,
          menu: (anchor: Anchor) =>
            void showMenu(
              viewMenu("view", view, { pathOf, back: `${base}/active` }, anchor),
              anchor,
            ),
        })),
      ]}
    />
  );
}
