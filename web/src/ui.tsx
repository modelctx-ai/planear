import { X } from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, useLocation } from "wouter";
import { tr } from "./i18n.ts";

/** 浮层由模块级状态管理，操作函数不必是组件也能打开菜单、对话框和提示。 */

export interface MenuItem {
  key: string;
  label: string;
  /** 名称之后较淡的一段，放不下时截断。 */
  detail?: string;
  icon?: ReactNode;
  hint?: string;
  end?: ReactNode;
  /** 名称之外也能搜到它的文字。 */
  words?: string;
  selected?: boolean;
  run: () => void;
}
/** 菜单贴着的位置：触发它的元素，或右键的点。 */
export type Anchor = Pick<Element, "getBoundingClientRect" | "isConnected"> | null | undefined;
export const pointOf = (event: { clientX: number; clientY: number }): Anchor => {
  const rect = new DOMRect(event.clientX, event.clientY, 0, 0);
  return { getBoundingClientRect: () => rect, isConnected: true };
};
interface MenuState {
  /** 没有时居中显示。 */
  anchor?: Anchor;
  placeholder: string;
  items: MenuItem[];
  /** 随输入从服务端查找的条目，接在本地条目之后。 */
  search?: (text: string) => Promise<MenuItem[]>;
}
interface Toast {
  id: number;
  text: string;
  error: boolean;
}
interface Overlays {
  menu: MenuState | null;
  dialog: ReactNode;
  toasts: Toast[];
}

let state: Overlays = { menu: null, dialog: null, toasts: [] };
const listeners = new Set<() => void>();
function set(patch: Partial<Overlays>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}
const useOverlays = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );

export const openMenu = (menu: MenuState) => set({ menu });
export const openDialog = (dialog: ReactNode) => set({ dialog });
export const closeDialog = () => set({ dialog: null });

let toastId = 0;
export function toast(text: string, error = false) {
  const id = ++toastId;
  set({ toasts: [...state.toasts, { id, text, error }] });
  setTimeout(() => dismiss(id), error ? 8000 : 3000);
}
const dismiss = (id: number) => set({ toasts: state.toasts.filter((t) => t.id !== id) });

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

export function Overlays() {
  const { menu, dialog, toasts } = useOverlays();
  return (
    <>
      {dialog}
      {menu && <Menu key={menu.placeholder} {...menu} />}
      <div className="toasts" role="status">
        {toasts.map((t) => (
          <button
            key={t.id}
            type="button"
            className={t.error ? "toast error" : "toast"}
            onClick={() => dismiss(t.id)}
          >
            {t.text}
          </button>
        ))}
      </div>
    </>
  );
}

function Menu({ anchor, placeholder, items, search }: MenuState) {
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<MenuItem[]>([]);
  const box = useRef<HTMLDialogElement>(null);
  const listId = useId();

  const shown = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const local = items.filter((item) => {
      const label = `${item.label} ${item.key} ${item.words ?? ""}`.toLowerCase();
      return words.every((word) => label.includes(word));
    });
    return [...local, ...found];
  }, [items, text, found]);

  useEffect(() => {
    if (!search || !text.trim()) {
      setFound([]);
      return;
    }
    let current = true;
    const timer = setTimeout(async () => {
      const results = await search(text.trim()).catch(() => []);
      if (current) setFound(results);
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search, text]);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const previous = document.activeElement;
    element.showModal();
    return () => {
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);

  // 菜单贴着触发它的元素，放不下时改到上方或左移。
  useLayoutEffect(() => {
    const element = box.current;
    // 触发它的元素已移除时留在原处。
    if (!element || !anchor?.isConnected) return;
    const at = anchor.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = element;
    const below = at.bottom + 4 + height <= innerHeight - 8;
    element.style.left = `${Math.max(8, Math.min(at.left, innerWidth - width - 8))}px`;
    element.style.top = `${below ? at.bottom + 4 : Math.max(8, at.top - height - 4)}px`;
  });

  const close = () => set({ menu: null });
  const choose = (item: MenuItem | undefined) => {
    if (!item) return;
    close();
    item.run();
  };
  const move = (step: number) => {
    const next = Math.max(0, Math.min(shown.length - 1, active + step));
    setActive(next);
    document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
  };

  return (
    <dialog
      ref={box}
      className={anchor ? "menu anchored" : "menu palette"}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onPointerDown={(event) => event.target === event.currentTarget && close()}
    >
      <div>
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={`${listId}-${active}`}
          aria-label={placeholder}
          placeholder={placeholder}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown") move(1);
            else if (event.key === "ArrowUp") move(-1);
            else if (event.key === "Enter") choose(shown[active]);
            else return;
            event.preventDefault();
          }}
        />
        <div role="listbox" id={listId} aria-label={placeholder}>
          {shown.map((item, index) => (
            // biome-ignore lint/a11y/useFocusableInteractive: 焦点留在输入框，由 aria-activedescendant 指示
            // biome-ignore lint/a11y/useKeyWithClickEvents: 键盘操作在输入框处理
            <div
              key={item.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={item.selected ?? false}
              className={index === active ? "option active" : "option"}
              onPointerMove={() => setActive(index)}
              onClick={() => choose(item)}
            >
              {item.icon && <span className="option-icon">{item.icon}</span>}
              <span className="grow truncate">
                {item.label}
                {item.detail && <span className="muted"> {item.detail}</span>}
              </span>
              {item.end}
              {item.selected && <span aria-hidden>✓</span>}
              {item.hint && <kbd>{item.hint}</kbd>}
            </div>
          ))}
        </div>
      </div>
    </dialog>
  );
}

export function Dialog({
  title,
  submit,
  onSubmit,
  onDismiss,
  children,
}: {
  title: string;
  /** 只供查看的对话框没有提交按钮。 */
  submit?: string;
  /** 抛出错误时对话框保持打开。 */
  onSubmit?: (form: FormData) => Promise<unknown>;
  /** 未提交就关闭时调用。 */
  onDismiss?: (form: FormData) => void;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    box.current?.showModal();
    box.current?.querySelector<HTMLElement>("[data-focus]")?.focus();
  }, []);
  const dismiss = () => {
    const form = box.current?.querySelector("form");
    if (form && !busy) onDismiss?.(new FormData(form));
    closeDialog();
  };
  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !onSubmit) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    if (await attempt(() => onSubmit(form))) closeDialog();
    else setBusy(false);
  };
  return (
    <dialog ref={box} className="dialog" aria-labelledby={titleId} onClose={dismiss}>
      <form
        onSubmit={send}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.requestSubmit();
          }
        }}
      >
        <header>
          <h2 id={titleId}>{title}</h2>
          <IconButton label={tr("关闭", "Close")} onClick={dismiss}>
            <X />
          </IconButton>
        </header>
        {children}
        {submit && (
          <footer>
            <button type="submit" className="primary" disabled={busy}>
              {submit}
            </button>
          </footer>
        )}
      </form>
    </dialog>
  );
}

export const textOf = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** 只需要一段文字的操作，如原因或交接说明。 */
export function askText(
  title: string,
  placeholder: string,
  submit: string,
  run: (text: string) => Promise<unknown>,
) {
  openDialog(
    <Dialog title={title} submit={submit} onSubmit={(form) => run(textOf(form, "text"))}>
      <textarea name="text" required data-focus rows={4} placeholder={placeholder} />
    </Dialog>,
  );
}

export function IconButton({
  label,
  onClick,
  children,
  ...rest
}: {
  label: string;
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      className="icon"
      aria-label={label}
      aria-pressed={rest.pressed}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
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

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

// 按下 G 或 M 后一秒内，下一个键按“g 键”查找。
const PREFIXES = ["g", "m"];
let pending: { prefix: string; until: number } | null = null;
let chord: string | null = null;
let chordEvent: KeyboardEvent | null = null;

const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
/** 快捷键提示中的 ⌘ 与 ⌥，在 Windows 和 Linux 上为 Ctrl 与 Alt。 */
export const MOD = isMac ? "⌘" : "Ctrl ";
export const ALT = isMac ? "⌥" : "Alt ";

const CODES: Record<string, string> = { Comma: ",", Period: "." };
/** 按键的名称，如 x、?、shift+d、alt+ArrowUp、mod+shift+m。mod 为 ⌘ 或 Ctrl。 */
function nameOf(event: KeyboardEvent): string {
  const mod = event.metaKey || event.ctrlKey;
  const single = event.key.length === 1;
  let key = single ? event.key.toLowerCase() : event.key;
  // 与 ⌥ 或 ⌘⇧ 同按时，key 可能是别的字符，改按键位判断。
  if (event.altKey || (mod && event.shiftKey)) {
    key = /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase() ?? CODES[event.code] ?? key;
  }
  if (key === " ") key = "Space";
  const shift = event.shiftKey && (mod || event.altKey || !single || /^[a-z]$/.test(key));
  return `${mod ? "mod+" : ""}${event.altKey ? "alt+" : ""}${shift ? "shift+" : ""}${key}`;
}

/** 快捷键，名称见 nameOf，或“g h”这样的两键组合。输入文字或有浮层时不响应。 */
export function useKeys(keys: Record<string, (event: KeyboardEvent) => void>) {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (isTyping(event.target) || state.menu || state.dialog) return;
      const key = nameOf(event);
      // 同一按键会经过多个监听，组合状态只在第一次处理时变化。
      if (chordEvent !== event) {
        chordEvent = event;
        chord = pending && Date.now() < pending.until ? pending.prefix : null;
        pending =
          !chord && PREFIXES.includes(key) ? { prefix: key, until: Date.now() + 1000 } : null;
      }
      const run = latest.current[chord ? `${chord} ${key}` : key];
      if (!run) return;
      // 聚焦在按钮或链接上时，回车和空格应触发它自身。
      const focused = event.target instanceof Element && event.target.closest("a, button");
      if ((key === "Enter" || key === "Space") && focused) return;
      event.preventDefault();
      run(event);
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
}

export const hasOverlay = () => Boolean(state.menu || state.dialog);

/** 第一行是标题与操作。有页签时，页签与筛选、显示占第二行。 */
export function PageHeader({
  title,
  actions,
  tabs,
  tools,
}: {
  title: ReactNode;
  actions?: ReactNode;
  tabs?: ReactNode;
  tools?: ReactNode;
}) {
  const toolbar = tools && <div className="toolbar">{tools}</div>;
  return (
    <header className="page-header">
      <div className="bar">
        {title}
        <span className="grow" />
        {actions}
        {!tabs && toolbar}
      </div>
      {tabs && (
        <div className="bar">
          {tabs}
          <span className="grow" />
          {toolbar}
        </div>
      )}
    </header>
  );
}

/** 当前页面在某个页签之下时标出它。exact 的页签只匹配自身。 */
export function Tabs({
  label,
  items,
}: {
  label: string;
  items: { href: string; name: string; exact?: boolean }[];
}) {
  const [location] = useLocation();
  return (
    <nav className="tabs" aria-label={label}>
      {items.map(({ href, name, exact }) => {
        const current = location === href || (!exact && location.startsWith(`${href}/`));
        return (
          <Link key={href} href={href} aria-current={current ? "page" : undefined}>
            {name}
          </Link>
        );
      })}
    </nav>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;
export const Failed = ({ error }: { error: Error | null }) =>
  error ? <p className="empty error">{error.message}</p> : null;
