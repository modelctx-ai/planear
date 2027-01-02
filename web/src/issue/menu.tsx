import { ArrowUpDown, Copy, Ellipsis, Replace, Waypoints } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import type { Issue } from "../../../src/contract/index.ts";
import { readCached } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { keyText, useKeys } from "../ui/keys.ts";
import {
  type Anchor,
  attempt,
  type Menu,
  type MenuItem,
  openMenu,
  showMenu,
  toast,
} from "../ui/overlay.tsx";
import { openInTab } from "../ui/tab-menu.tsx";
import {
  ACTIONS,
  type Action,
  type ActionId,
  actionOf,
  type Context,
  isAvailable,
} from "./actions.tsx";
import { common, listOf, type Targets } from "./change.ts";
import { areEstimated } from "./estimate.tsx";

/** 任务操作的几个入口，内容都取自操作清单。 */

type Entry = ActionId | { name: string; icon: ReactNode; of: ActionId[] };
const LAYOUT: Entry[][] = [
  ["to-todo", "claim", "deliver", "release", "revoke", "accept", "reject", "withdraw", "prompt"],
  [
    "status",
    "priority",
    "assignee",
    "labels",
    "due",
    {
      name: tr("更多属性", "More properties"),
      icon: <Ellipsis />,
      of: ["estimate", "cycle", "milestone", "project", "review", "rename"],
    },
  ],
  [
    "sub-issue",
    {
      name: tr("关系", "Relations"),
      icon: <Waypoints />,
      of: ["parent", "blocked-by", "blocks", "related", "duplicate"],
    },
    {
      name: tr("移动", "Move"),
      icon: <ArrowUpDown />,
      of: ["move-top", "move-up", "move-down", "move-bottom"],
    },
  ],
  [
    {
      name: tr("复制", "Copy"),
      icon: <Copy />,
      of: ["copy-id", "copy-link", "copy-branch", "copy-title", "copy-markdown"],
    },
    "clone",
    { name: tr("转换", "Convert"), icon: <Replace />, of: ["template", "repeat"] },
    "history",
  ],
  ["favorite", "remind", "follow"],
  ["reopen", "cancel", "archive", "restore", "delete"],
];

function itemOf(id: ActionId, issues: Issue[], section?: string | number): MenuItem {
  const { name, icon, keys, menu, run, danger }: Action = actionOf(id);
  return {
    key: id,
    label: name,
    icon: typeof icon === "function" ? icon(issues) : icon,
    ...(section !== undefined && { section }),
    ...(keys?.[0] && { hint: keyText(keys[0]), shortcut: keys[0] }),
    ...(danger && { danger }),
    ...(menu ? { menu: () => menu(issues) } : { run: () => void run?.(issues) }),
  };
}

/** 清单中的几项合成一个菜单。 */
export const groupMenu = (placeholder: string, ids: ActionId[], issues: Issue[]): Menu => ({
  placeholder,
  plain: true,
  items: ids.map((id) => itemOf(id, issues)),
});

/** 判断哪些操作可用要用到的事实。 */
async function contextOf(issues: Issue[]): Promise<Context> {
  const [first] = issues;
  const waiting = issues.length === 1 && first?.phase === "in_review";
  const project = common(issues, (issue) => issue.projectId);
  const [me, home, estimated, detail] = await Promise.all([
    readCached("member.me", {}),
    project ? readCached("project.get", { project }) : undefined,
    areEstimated(issues),
    waiting ? readCached("issue.get", { issue: first.id }) : undefined,
  ]);
  return { me, project: home, estimated, detail };
}

/** first 为排在最前的条目。 */
export const openIssueMenu = (targets: Targets, anchor?: Anchor, first: MenuItem[] = []) =>
  attempt(async () => {
    const issues = listOf(targets);
    const only = issues.length === 1 && issues[0];
    const context = await contextOf(issues);
    const usable = (id: ActionId) => isAvailable(actionOf(id), issues, context);
    const items = LAYOUT.flatMap((entries, section) =>
      entries.flatMap((entry): MenuItem[] => {
        if (typeof entry === "string") return usable(entry) ? [itemOf(entry, issues, section)] : [];
        const own = entry.of.filter(usable);
        if (!own.length) return [];
        const menu = () => groupMenu(entry.name, own, issues);
        return [{ key: entry.name, label: entry.name, icon: entry.icon, section, menu }];
      }),
    );
    openMenu({
      anchor,
      placeholder:
        issues.length > 1
          ? tr(`对 ${issues.length} 条任务操作`, `Actions for ${plural(issues.length, "issue")}`)
          : tr("更多操作", "More actions"),
      plain: true,
      items: [
        ...first,
        ...(only && location.pathname !== issuePath(only) ? openInTab(issuePath(only), -1) : []),
        ...items,
      ],
    });
  });

/** 执行清单中的一个操作，需要选择的先打开菜单。 */
export function perform(id: ActionId, issues: Issue[], anchor?: Anchor): unknown {
  const { many, menu, run }: Action = actionOf(id);
  if (issues.length > 1 && !many)
    return toast(tr("一次只能对一条任务这样做", "This works on one issue at a time"));
  if (menu) return void showMenu(menu(issues), anchor);
  return run?.(issues);
}

/** 命令菜单与快捷键当前针对的任务。 */
let current: Issue[] = [];
/** 命令菜单中对当前任务的全部操作。没有当前任务时为空。 */
export function currentCommands(): { name: string; load: () => Promise<MenuItem[]> } | null {
  const issues = current;
  const [first] = issues;
  if (!first) return null;
  const ids = Object.keys(ACTIONS) as ActionId[];
  return {
    name:
      issues.length > 1
        ? tr(`${issues.length} 条任务`, plural(issues.length, "issue"))
        : `${first.identifier} ${first.title}`,
    load: async () => {
      const context = await contextOf(issues);
      return ids
        .filter((id) => isAvailable(actionOf(id), issues, context))
        .map((id) => itemOf(id, issues, ""));
    },
  };
}

/** 行和属性栏里没有对应位置的，始终在上方居中。 */
const CENTERED: ReadonlySet<ActionId> = new Set<ActionId>([
  "due",
  "remind",
  "parent",
  "blocked-by",
  "blocks",
  "related",
  "duplicate",
]);

/** 对 issues 生效的快捷键。为空时不占用按键。 */
export function useIssueKeys(
  issues: Issue[],
  /** 菜单贴着哪里，没有对应位置的居中。 */
  anchorOf: (id: ActionId) => Anchor = () => null,
) {
  useEffect(() => {
    current = issues;
    return () => {
      current = [];
    };
  });
  const bindings = (Object.keys(ACTIONS) as ActionId[]).flatMap((id) =>
    (actionOf(id).keys ?? []).map((key) => [
      key,
      () => {
        const action = actionOf(id);
        const go = () => perform(id, issues, CENTERED.has(id) ? null : anchorOf(id));
        if (issues.length > 1 && !action.many) return go();
        // 只看任务自身的立即执行，紧接着输入的字才不会丢；复制也要在按键的当下决定是否接管。
        if (action.many !== "project" && !action.given)
          return (action.when?.(issues) ?? true) ? go() : undefined;
        void attempt(async () => {
          if (isAvailable(action, issues, await contextOf(issues))) go();
        });
      },
    ]),
  );
  useKeys(issues.length ? Object.fromEntries(bindings) : {});
}
