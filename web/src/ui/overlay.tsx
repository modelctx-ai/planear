import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { tr } from "../lib/i18n.ts";

/** 浮层由模块级状态管理，操作函数不必是组件也能打开菜单、对话框和提示。 */

export interface MenuItem {
  key: string;
  label: string;
  /** 名称之后较淡的一段，放不下时截断。 */
  detail?: ReactNode;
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
  action: ToastAction | undefined;
}
interface ToastAction {
  label: string;
  run: () => void;
}
export interface Overlays {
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
export function toast(text: string, error = false, action?: ToastAction) {
  const id = ++toastId;
  set({ toasts: [...state.toasts, { id, text, error, action }] });
  setTimeout(() => dismiss(id), error || action ? 8000 : 3000);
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
          <div key={t.id} className={t.error ? "toast error" : "toast"}>
            <button type="button" className="bare" onClick={() => dismiss(t.id)}>
              {t.text}
            </button>
            {t.action && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  dismiss(t.id);
                  t.action?.run();
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

/** 把浮层放在某处下方，放不下时改到上方或左移。 */
export function placeBy(element: HTMLElement, at: DOMRect) {
  const { offsetWidth: width, offsetHeight: height } = element;
  const below = at.bottom + 4 + height <= innerHeight - 8;
  element.style.left = `${Math.max(8, Math.min(at.left, innerWidth - width - 8))}px`;
  element.style.top = `${below ? at.bottom + 4 : Math.max(8, at.top - height - 4)}px`;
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

  // 菜单贴着触发它的元素。
  useLayoutEffect(() => {
    const element = box.current;
    // 触发它的元素已移除时留在原处。
    if (!element || !anchor?.isConnected) return;
    placeBy(element, anchor.getBoundingClientRect());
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

export async function copy(text: string, done = tr("已复制", "Copied")) {
  await attempt(async () => {
    await navigator.clipboard.writeText(text);
    toast(done);
  });
}
