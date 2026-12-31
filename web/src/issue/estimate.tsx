import { useCallback, useMemo } from "react";
import { ESTIMATES } from "../../../src/contract/estimates.ts";
import type { Issue } from "../../../src/contract/index.ts";
import { readCached, useRead } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import type { Menu } from "../ui/overlay.tsx";
import { change, common, type Targets } from "./change.ts";

export const pointsName = (points: number) => tr(`${points} 点`, plural(points, "point"));

/** 所属团队开启了预估的项目。 */
export function useEstimated(): { any: boolean; has: (projectId: string) => boolean } {
  const { data: teams } = useRead("team.list", {});
  const { data: projects } = useRead("project.list", {});
  const ids = useMemo(() => {
    const on = new Set(teams?.filter((team) => team.estimates).map((team) => team.id));
    return new Set(projects?.filter(({ team }) => team && on.has(team.id)).map(({ id }) => id));
  }, [teams, projects]);
  return { any: ids.size > 0, has: useCallback((id) => ids.has(id), [ids]) };
}

/** 全部任务所属的团队都开启了预估。 */
export async function areEstimated(issues: Issue[]): Promise<boolean> {
  const [teams, projects] = await Promise.all([
    readCached("team.list", {}),
    readCached("project.list", {}),
  ]);
  return issues.every(({ projectId }) => {
    const team = projects.find((project) => project.id === projectId)?.team?.id;
    return teams.some(({ id, estimates }) => id === team && estimates);
  });
}

/** 数字键就是点数，0 为无。 */
export const chooseEstimate = (
  current: number | null | undefined,
  run: (points: number | null) => void,
): Menu => ({
  placeholder: tr("预估", "Estimate"),
  hint: "⇧E",
  items: [null, ...ESTIMATES].map((points) => ({
    key: String(points ?? 0),
    label: points === null ? tr("无预估", "No estimate") : pointsName(points),
    digit: points ?? 0,
    selected: points === current,
    run: () => run(points),
  })),
});

export const estimateMenu = (issues: Targets) =>
  chooseEstimate(
    common(issues, (issue) => issue.estimate),
    (estimate) => void change(issues, { estimate }),
  );
