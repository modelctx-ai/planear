import type { Filter, Phase } from "../../../src/contract/index.ts";
import { tr } from "../lib/i18n.ts";
import type { Query } from "./browser.tsx";
import { DISPLAY } from "./display.tsx";

const PHASES: Record<string, Phase[]> = {
  active: ["todo", "in_progress", "in_review"],
  backlog: ["backlog"],
};

/** 任务列表按进度分的三个页签，base 为全部任务的地址。 */
export const phaseTabs = (base: string) => [
  { href: `${base}/active`, name: tr("活跃", "Active") },
  { href: `${base}/backlog`, name: tr("待整理", "Backlog") },
  { href: base, name: tr("全部", "All issues"), exact: true },
];

/** 页签自身的范围，全部时为空。 */
export const phaseScope = (tab: string | undefined): Filter | undefined => {
  const values = tab && PHASES[tab];
  return values ? { field: "phase", op: "in", values } : undefined;
};

/** 按状态分组、只留近一周结束的，多数任务页面由此开始。 */
export const BY_PHASE: Query = {
  filter: { all: [] },
  display: { ...DISPLAY, groupBy: { field: "phase" }, ended: "week" },
};
