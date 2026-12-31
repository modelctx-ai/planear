import { FileText } from "lucide-react";
import { navigate } from "wouter/use-browser-location";
import { FavoriteIcon, favoritePath } from "../common/favorites.tsx";
import { pickIssue } from "../issue/pick.tsx";
import { read } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName } from "../lib/names.ts";
import { cyclePath, issuePath } from "../lib/paths.ts";
import { Avatar } from "../ui/bits.tsx";
import { CycleIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { attempt, type MenuItem, openMenu } from "../ui/overlay.tsx";

/** 按名称打开：先按 O，再按对象的字母。 */

const pick = (placeholder: string, items: () => Promise<MenuItem[]>) => () =>
  void attempt(async () => openMenu({ placeholder, items: await items() }));

const issueViews = async (): Promise<MenuItem[]> => {
  const [views, projectViews] = await Promise.all([
    read("view.list", {}),
    read("project_view.list", {}),
  ]);
  return [
    ...views.map((view) => ({ ...view, href: `/view/${view.id}` })),
    ...projectViews.map((view) => ({ ...view, href: `/projects/${view.id}` })),
  ].map((view) => ({
    key: view.id,
    label: view.name,
    icon: <ObjectIcon kind="view" of={view} />,
    run: () => navigate(view.href),
  }));
};

export const OPEN_KEYS = {
  "o i": () =>
    void pickIssue(tr("打开任务", "Open issue"), undefined, async (issue) =>
      navigate(issuePath(issue)),
    ),
  "o p": pick(tr("打开项目", "Open project"), async () =>
    (await read("project.list", {})).map((project) => ({
      key: project.id,
      label: `${project.key} ${project.name}`,
      icon: <ObjectIcon kind="project" of={project} />,
      run: () => navigate(`/project/${project.key}`),
    })),
  ),
  "o t": pick(tr("打开团队", "Open team"), async () =>
    (await read("team.list", {})).map((team) => ({
      key: team.id,
      label: `${team.key} ${team.name}`,
      icon: <ObjectIcon kind="team" of={team} />,
      run: () => navigate(`/team/${team.key}`),
    })),
  ),
  "o c": pick(tr("打开周期", "Open cycle"), async () => {
    const teams = await read("team.list", {});
    const cycles = await Promise.all(teams.map((team) => read("cycle.list", { team: team.id })));
    return teams.flatMap((team, index) =>
      (cycles[index] ?? [])
        .filter((cycle) => !cycle.closedAt)
        .map((cycle) => ({
          key: cycle.id,
          label: `${team.name} ${cycleName(cycle)}`,
          icon: <CycleIcon cycle={cycle} />,
          run: () => navigate(cyclePath(cycle)),
        })),
    );
  }),
  "o v": pick(tr("打开视图", "Open view"), issueViews),
  "o f": pick(tr("打开收藏", "Open favorite"), async () =>
    (await read("favorite.list", {})).map((favorite) => ({
      key: favorite.id,
      label: favorite.name,
      words: favorite.key ?? "",
      icon: <FavoriteIcon of={favorite} />,
      run: () => navigate(favoritePath(favorite)),
    })),
  ),
  "o u": pick(tr("打开成员", "Open member"), async () =>
    (await read("member.list", {}))
      .filter((member) => !member.disabled)
      .map((member) => ({
        key: member.id,
        label: member.name,
        words: member.handle,
        icon: <Avatar member={member} />,
        run: () => navigate(`/member/${member.handle}`),
      })),
  ),
  "o d": pick(tr("打开文档", "Open document"), async () =>
    (await read("document.list", {})).items.map((document) => ({
      key: document.id,
      label: document.title,
      icon: <FileText />,
      run: () => navigate(`/document/${document.id}`),
    })),
  ),
};
