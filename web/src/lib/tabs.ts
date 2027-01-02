import { createContext, useSyncExternalStore } from "react";
import { navigate } from "wouter/use-browser-location";

/**
 * 站内标签页。地址栏总是当前标签页的地址，其余标签页的地址记在这里。
 * 规则见 docs/ui/tabs.md。
 */
export interface Tab {
  id: string;
  /** 含查询串和锚点。 */
  path: string;
  /** 在这个标签页里依次看过的，供返回用。 */
  trail: readonly string[];
  /** 从哪个标签页打开的。 */
  opener?: string;
}
interface State {
  tabs: readonly Tab[];
  active: string;
  /** 下一个标签页的编号，用过的不再用。 */
  next: number;
}
/** 随浏览记录保存，后退时据此回到当时的标签页。 */
interface Entry {
  tab: string;
  trail: readonly string[];
  /** 上一条浏览记录也在这个标签页里。 */
  within: boolean;
}

/** 与 ui/screen.ts 中的手机宽度一致，手机上没有标签栏。 */
const phone = matchMedia("(max-width: 560px)");
export const hasTabs = () => !phone.matches;
const KEY = "signal.tabs";
const MOST_BACK = 20;
const HOME = "/";

const here = () => location.pathname + location.search + location.hash;
const withoutHash = (path: string) => path.replace(/#.*/, "");

/** 刷新后还在；新开的浏览器标签页从一个开始。 */
function restore(): State {
  let saved: State | null = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
  } catch {
    // 存不了或内容坏了时，只有当前这一个。
  }
  const path = here();
  const entry: Entry | null = history.state;
  const current =
    saved?.tabs.find(({ id }) => id === entry?.tab) ??
    saved?.tabs.find(({ id }) => id === saved.active);
  if (!saved || !current) return { tabs: [{ id: "1", path, trail: [] }], active: "1", next: 2 };
  // 在地址栏里输入的，没有可退的。
  const trail = entry ? current.trail : [];
  const tabs = saved.tabs.map((tab) => (tab === current ? { ...tab, path, trail } : tab));
  return { ...saved, tabs, active: current.id };
}

let state = restore();
const listeners = new Set<() => void>();
function set(next: State) {
  state = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // 只是刷新后不再保留。
  }
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const find = (id: string) => state.tabs.find((tab) => tab.id === id);
const active = () => find(state.active) as Tab;

export const useTabs = () => useSyncExternalStore(subscribe, () => state);

/* 地址变化 */

let within = Boolean((history.state as Entry | null)?.within);
/** 记下当前标签页的新地址，并写进这条浏览记录。 */
function settle(trail: readonly string[], inside: boolean, id = state.active) {
  within = inside;
  const entry: Entry = { tab: id, trail, within };
  // 用原型上的，不触发 wouter 的事件。
  History.prototype.replaceState.call(history, entry, "");
  const tabs = state.tabs.map((tab) => (tab.id === id ? { ...tab, path: here(), trail } : tab));
  set({ ...state, tabs, active: id });
}
settle(active().trail, within);

/** 换标签页引起的地址变化自己会记下。 */
let moving = false;
const advance = () => {
  const { path, trail } = active();
  settle([...trail, withoutHash(path)].slice(-MOST_BACK), true);
};
addEventListener("pushState", () => {
  if (!moving) advance();
});
addEventListener("replaceState", () => {
  if (!moving) settle(active().trail, within);
});
addEventListener("popstate", () => {
  const entry: Entry | null = history.state;
  // 点了指向本页某处的链接，是新的一条。
  if (!entry) return advance();
  // 当时的标签页已关闭时，在当前标签页里打开。
  const known = Boolean(find(entry.tab));
  settle(entry.trail, known && entry.within, known ? entry.tab : state.active);
});

function go(next: State, trail: readonly string[], path: string, replace: boolean) {
  state = next;
  moving = true;
  navigate(path, { replace });
  moving = false;
  settle(trail, false);
}

/** 在本标签页里退回上一页。没有上一页时返回 false。 */
export function goBackInTab(): boolean {
  if (within) {
    history.back();
    return true;
  }
  const { trail } = active();
  const last = trail.at(-1);
  if (last === undefined) return false;
  go(state, trail.slice(0, -1), last, false);
  return true;
}

/* 打开、切换与关闭 */

/** 换到某个标签页。离开的去掉锚点，回来时停在原处而不是再跳过去。 */
function show(id: string, tabs: readonly Tab[], replace = false) {
  const to = tabs.find((tab) => tab.id === id);
  if (!to) return;
  const left = tabs.map((tab) =>
    tab.id === state.active && tab.id !== id ? { ...tab, path: withoutHash(tab.path) } : tab,
  );
  go({ ...state, tabs: left, active: id }, to.trail, to.path, replace);
}

export const showTab = (id: string) => id !== state.active && show(id, state.tabs);
/** 换到相邻的标签页，到头后循环。 */
export function stepTab(by: 1 | -1) {
  const { tabs } = state;
  const at = tabs.findIndex(({ id }) => id === state.active) + by;
  showTab(tabs[(at + tabs.length) % tabs.length]?.id ?? state.active);
}

/** 接在当前标签页之后；background 时不换过去。手机上没有标签栏，在原处打开。 */
export function openTab(path: string = HOME, background = false) {
  if (phone.matches) return navigate(path);
  const { tabs, active: opener, next } = state;
  const id = String(next);
  let at = tabs.findIndex((tab) => tab.id === opener) + 1;
  // 连续在后台打开的按先后排列。
  while (tabs[at]?.opener === opener) at++;
  const opened = tabs.toSpliced(at, 0, { id, path, trail: [], opener });
  for (const values of kept) values.set(id, values.get(opener));
  state = { ...state, next: next + 1 };
  if (background) set({ ...state, tabs: opened });
  else show(id, opened);
}

/** 只留下符合条件的。当前的被关闭时，换到从同一处打开的下一个，再是打开它的，再是相邻的。 */
function keep(remains: (tab: Tab, index: number) => boolean) {
  const tabs = state.tabs.filter(remains);
  const at = state.tabs.findIndex(({ id }) => id === state.active);
  const from = state.tabs[at];
  if (!from || !tabs.length) return;
  for (const { id } of state.tabs)
    if (!tabs.some((tab) => tab.id === id)) for (const values of kept) values.delete(id);
  if (tabs.includes(from)) return set({ ...state, tabs });
  const after = state.tabs.slice(at + 1).find((tab) => tabs.includes(tab));
  const before = state.tabs.slice(0, at).findLast((tab) => tabs.includes(tab));
  const sibling = after?.opener === from.opener ? after : undefined;
  const to = sibling ?? tabs.find(({ id }) => id === from.opener) ?? after ?? before;
  // 替换而不是新增，后退时不会回到已关闭的。
  if (to) show(to.id, tabs, true);
}
export const closeTab = (id = state.active) => keep((tab) => tab.id !== id);
export const closeOtherTabs = (id = state.active) => keep((tab) => tab.id === id);
export function closeTabsAfter(id: string) {
  const at = state.tabs.findIndex((tab) => tab.id === id);
  keep((_, index) => index <= at);
}
/** 移到第几个之前，等于个数时为最后。 */
export function moveTab(id: string, before: number) {
  const from = state.tabs.findIndex((tab) => tab.id === id);
  const moved = state.tabs[from];
  if (!moved) return;
  const rest = state.tabs.toSpliced(from, 1);
  set({ ...state, tabs: rest.toSpliced(before > from ? before - 1 : before, 0, moved) });
}

/* 标签页里的页面 */

/** 页面所在的标签页。看不见的标签页仍会渲染，不能当作当前的。 */
export const TabId = createContext("");

/** 每个标签页各有一份的值，新开的从原标签页带一份过去。 */
const kept = new Set<Map<string, unknown>>();
export function perTab<T>() {
  const values = new Map<string, T | undefined>();
  kept.add(values as Map<string, unknown>);
  return values;
}

const pathIn = (id: string | null) => find(id ?? state.active)?.path ?? HOME;
/** 供 Router 使用的地址：某个标签页的；为空时是当前标签页的。 */
export function tabLocation(id: string | null) {
  const path = () => pathIn(id).replace(/[?#].*/, "");
  const search = () => /\?[^#]*/.exec(pathIn(id))?.[0] ?? "";
  const hook = (): [string, typeof navigate] => [useSyncExternalStore(subscribe, path), navigate];
  hook.searchHook = () => useSyncExternalStore(subscribe, search);
  return hook;
}
