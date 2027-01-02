import { type ReactNode, useSyncExternalStore } from "react";
import { tr } from "../lib/i18n.ts";

/** 浮层由模块级状态管理，操作函数不必是组件也能打开菜单、对话框和提示。显示在 overlays.tsx。 */

export interface MenuItem {
  key: string;
  label: string;
  /** 名称之后较淡的一段，放不下时截断。 */
  detail?: ReactNode;
  icon?: ReactNode;
  hint?: string | undefined;
  end?: ReactNode;
  /** 名称之外也能搜到它的文字。 */
  words?: string;
  selected?: boolean;
  /** 输入框为空时按下即选的数字。 */
  digit?: number;
  /** 菜单打开时直接执行它的快捷键。 */
  shortcut?: string | undefined;
  /** 与上一项不同时分段，文字作为段名。 */
  section?: string | number;
  /** 现在不能直接选，淡显。 */
  dim?: boolean;
  danger?: boolean;
  /** 选后不关闭，可继续选。 */
  stay?: boolean;
  /** 展开下一层，不执行 run。 */
  menu?: (() => Menu | Promise<Menu>) | undefined;
  run?: () => void;
  /** 按住 ⌘ 选择时，在新的站内标签页打开的地址。 */
  href?: string;
}
/** 菜单贴着的位置：触发它的元素，或右键的点。 */
export type Anchor = Pick<Element, "getBoundingClientRect" | "isConnected"> | null | undefined;
export const pointOf = (event: { clientX: number; clientY: number }): Anchor => {
  const rect = new DOMRect(event.clientX, event.clientY, 0, 0);
  return { getBoundingClientRect: () => rect, isConnected: true };
};
export interface Menu {
  placeholder: string;
  /** 给出函数时，每次选后重新取。 */
  items: MenuItem[] | (() => MenuItem[]);
  /** 条目还在读取。先打开，输入的字和回车不会丢；读完才列出条目。 */
  loading?: Promise<unknown>;
  /** 没有输入框，用于右键菜单。 */
  plain?: boolean;
  /** 打开它的快捷键，显示在输入框右侧。 */
  hint?: string | undefined;
  /** 按输入的文字给出的条目，排在最前。matched 为按名称找到的。 */
  typed?: (text: string, matched: MenuItem[]) => MenuItem[];
  /** 随输入从服务端查找的条目，接在本地条目之后。 */
  search?: (text: string) => Promise<MenuItem[]>;
  /** 命令菜单针对的对象，以及去掉它之后的菜单。 */
  target?: { name: string; clear: Menu };
  /** 输入框与条目之间的内容，改动后用 refresh 重新取条目。 */
  head?: (refresh: () => void) => ReactNode;
  footer?: (close: () => void) => ReactNode;
  /** 每行几个，只显示图标。 */
  grid?: number;
}
export interface MenuState extends Menu {
  /** 没有时居中显示。 */
  anchor?: Anchor;
}
interface Toast {
  id: number;
  text: string;
  error: boolean;
  actions: ToastAction[];
}
export interface ToastAction {
  label: string;
  run: () => void;
}
interface Overlays {
  menu: (MenuState & { id: number }) | null;
  dialog: ReactNode;
  /** 不压暗也不挡住页面的侧面板。 */
  aside: ReactNode;
  toasts: Toast[];
}

let state: Overlays = { menu: null, dialog: null, aside: null, toasts: [] };
const listeners = new Set<() => void>();
function set(patch: Partial<Overlays>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}
export const useOverlays = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );

let lastId = 0;
export const openMenu = (menu: MenuState) => set({ menu: { ...menu, id: ++lastId } });
export const closeMenu = () => set({ menu: null });
/** 内容要先读取的菜单。 */
export const showMenu = (menu: Menu | Promise<Menu>, anchor?: Anchor) =>
  attempt(async () => openMenu({ ...(await menu), anchor }));
export const openDialog = (dialog: ReactNode) => set({ dialog });
export const closeDialog = () => set({ dialog: null });
/** 再次打开即关闭。 */
export const toggleAside = (aside: ReactNode) => set({ aside: state.aside ? null : aside });
export const closeAside = () => set({ aside: null });

export function toast(text: string, error = false, ...actions: ToastAction[]) {
  const id = ++lastId;
  set({ toasts: [...state.toasts, { id, text, error, actions }] });
  setTimeout(() => dismiss(id), error || actions.length ? 8000 : 3000);
}
export const dismiss = (id: number) => set({ toasts: state.toasts.filter((t) => t.id !== id) });

/** 执行操作，拒绝原因以提示显示。成功时返回真。 */
export async function attempt(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), true);
    return false;
  }
}

/** 把浮层放在某处下方，放不下时改到上方或左移。 */
export function placeBy(element: HTMLElement, at: DOMRect) {
  const { offsetWidth: width, offsetHeight: height } = element;
  const below = at.bottom + 4 + height <= innerHeight - 8;
  element.style.left = `${Math.max(8, Math.min(at.left, innerWidth - width - 8))}px`;
  element.style.top = `${below ? at.bottom + 4 : Math.max(8, at.top - height - 4)}px`;
}

/** 删除前确认：贴着按钮的菜单，再点一次才执行。 */
export const confirmMenu = (
  title: string,
  label: string,
  run: () => Promise<unknown>,
  anchor?: Anchor,
) =>
  openMenu({
    anchor,
    placeholder: title,
    items: [{ key: "confirm", label, run: () => void attempt(run) }],
  });

export const hasOverlay = () => Boolean(state.menu || state.dialog);

export async function copy(text: string, done: string | null = tr("已复制", "Copied")) {
  return attempt(async () => {
    await navigator.clipboard.writeText(text);
    if (done) toast(done);
  });
}
