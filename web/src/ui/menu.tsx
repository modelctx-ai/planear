import { ChevronRight, X } from "lucide-react";
import {
  type CSSProperties,
  Fragment,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { tr } from "../lib/i18n.ts";
import { openTab } from "../lib/tabs.ts";
import { keyName } from "./keys.ts";
import {
  attempt,
  closeMenu,
  type Menu,
  type MenuItem,
  type MenuState,
  placeBy,
} from "./overlay.tsx";

/** 悬停多久展开下一层，斜着移向它时等多久才换。 */
const OPEN_DELAY = 120;
const AIM_DELAY = 300;

/** 贴着触发元素的菜单；没有位置时是居中的命令菜单，下一层在原处替换。 */
export function MenuDialog({ anchor, id: _, ...root }: MenuState & { id: number }) {
  const box = useRef<HTMLDialogElement>(null);
  const [path, setPath] = useState<{ name: string; menu: Menu }[]>([]);
  const [base, setBase] = useState<Menu>(root);
  const stacked = !anchor || innerWidth < 560;
  const menu = path.at(-1)?.menu ?? base;

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const previous = document.activeElement;
    // 打开之后它就不再有焦点，要先记下。
    const returns = previous?.matches("dialog *, :focus-visible");
    element.showModal();
    // 浏览器会把焦点给第一个可聚焦的元素，这里要的是输入框或列表。
    element.querySelector<HTMLElement>(".menu-panel :is(input, [role='menu'])")?.focus();
    // 回到对话框或用键盘聚焦的按钮。用鼠标点开的不回去，否则列表的回车会再次打开它。
    if (!returns) return;
    return () => {
      // 菜单移除之前，其他元素都不能获得焦点。
      queueMicrotask(() => {
        const idle = document.activeElement === document.body;
        if (idle && previous instanceof HTMLElement) previous.focus({ preventScroll: true });
      });
    };
  }, []);
  // 菜单贴着触发它的元素。已移除时留在原处。
  useLayoutEffect(() => {
    if (box.current && anchor?.isConnected) placeBy(box.current, anchor.getBoundingClientRect());
  });

  const names = [...(base.target ? [base.target.name] : []), ...path.map(({ name }) => name)];
  const back = () => {
    if (path.length) setPath(path.slice(0, -1));
    else if (base.target) setBase(base.target.clear);
  };
  return (
    <dialog
      ref={box}
      className={anchor ? (menu.plain ? "menu anchored plain" : "menu anchored") : "menu palette"}
      onCancel={(event) => {
        event.preventDefault();
        closeMenu();
      }}
      onPointerDown={(event) => event.target === event.currentTarget && closeMenu()}
    >
      {names.length > 0 && !anchor && (
        <div className="menu-path">
          {names.map((name, index) => (
            <button
              key={name}
              type="button"
              className="chip"
              onClick={() => (index === 0 && base.target ? setBase(base.target.clear) : back())}
            >
              <span className="truncate">{name}</span>
              {index === names.length - 1 && <X />}
            </button>
          ))}
        </div>
      )}
      <Panel
        key={path.length ? path.map(({ name }) => name).join("/") : (base.target?.name ?? "")}
        menu={menu}
        {...((path.length > 0 || base.target) && { back })}
        {...(stacked && {
          push: (item: MenuItem, next: Menu) =>
            setPath([...path, { name: item.label, menu: next }]),
        })}
      />
    </dialog>
  );
}

interface Child {
  item: MenuItem;
  menu: Menu;
  at: DOMRect;
  /** 由键盘或点击展开，焦点随之进入。 */
  entered: boolean;
}

function Panel({
  menu,
  back,
  push,
  place,
}: {
  menu: Menu;
  back?: () => void;
  /** 下一层在原处替换。没有时展开在旁边。 */
  push?: (item: MenuItem, menu: Menu) => void;
  place?: Child;
}) {
  const { placeholder, plain = false, typed, search, head, footer, hint, grid, loading } = menu;
  const [text, setText] = useState("");
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [ready, setReady] = useState(!loading);
  useEffect(() => {
    let current = true;
    void loading?.then(() => current && setReady(true));
    return () => {
      current = false;
    };
  }, [loading]);
  const all = typeof menu.items === "function" ? menu.items() : menu.items;
  const [active, setActive] = useState(() =>
    plain
      ? -1
      : Math.max(
          0,
          all.findIndex((item) => item.selected),
        ),
  );
  const [found, setFound] = useState<MenuItem[]>([]);
  const [child, setChild] = useState<Child | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLElement>(null);
  const listId = useId();

  const words = useMemo(() => text.toLowerCase().split(/\s+/).filter(Boolean), [text]);
  const local = all.filter((item) => {
    const label = `${item.label} ${item.key} ${item.words ?? ""}`.toLowerCase();
    return words.every((word) => label.includes(word));
  });
  const listed = new Set(local.flatMap((item) => item.href ?? []));
  const unlisted = found.filter((item) => !item.href || !listed.has(item.href));
  const shown = ready
    ? [...(words.length ? (typed?.(text.trim(), local) ?? []) : []), ...local, ...unlisted]
    : [];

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

  const scrollTo = (index: number) =>
    document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: "nearest" });
  const entered = place?.entered ?? true;
  useLayoutEffect(() => {
    if (entered) {
      field.current?.focus();
      if (plain && place && active < 0) setActive(0);
    }
    scrollTo(active);
  }, [entered]);
  // 放在上一层的右侧，放不下时换到左侧。
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || !place) return;
    const { offsetWidth: width, offsetHeight: height } = element;
    const { at } = place;
    const right = at.right + width <= innerWidth - 8;
    element.style.left = `${Math.max(8, right ? at.right : at.left - width)}px`;
    element.style.top = `${Math.max(8, Math.min(at.top - 5, innerHeight - height - 8))}px`;
  });

  /* 展开下一层 */

  const wanted = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(wanted.current), []);
  const openChild = (item: MenuItem, index: number, enter: boolean) =>
    attempt(async () => {
      if (!item.menu) return;
      if (child?.item.key === item.key) return setChild({ ...child, entered: enter });
      const option = document.getElementById(`${listId}-${index}`);
      const next = await item.menu();
      if (push) return push(item, next);
      const row = option?.getBoundingClientRect();
      const panel = root.current?.getBoundingClientRect();
      if (!row || !panel) return;
      const at = new DOMRect(panel.left + 2, row.top, panel.width - 4, row.height);
      setChild({ item, menu: next, at, entered: enter });
    });
  const last = useRef({ x: 0, y: 0 });
  const childBox = useRef<HTMLDivElement>(null);
  /** 指针正斜着移向已展开的下一层。 */
  const aiming = ({ clientX: x, clientY: y }: PointerEvent) => {
    const to = childBox.current?.querySelector(".menu-panel")?.getBoundingClientRect();
    const from = last.current;
    last.current = { x, y };
    if (!to || x === from.x) return false;
    const edge = to.left >= x ? to.left : to.right;
    if (Math.sign(edge - x) !== Math.sign(x - from.x)) return false;
    const hit = y + ((y - from.y) / (x - from.x)) * (edge - x);
    return hit > to.top - 20 && hit < to.bottom + 20;
  };
  const hover = (event: PointerEvent, item: MenuItem, index: number) => {
    const toward = aiming(event);
    clearTimeout(wanted.current);
    if (!toward || !child) setActive(index);
    if (push || child?.item.key === item.key || (!child && !item.menu)) return;
    wanted.current = setTimeout(
      () => {
        setActive(index);
        if (item.menu) void openChild(item, index, false);
        else leaveChild();
      },
      toward ? AIM_DELAY : OPEN_DELAY,
    );
  };
  const leaveChild = () => {
    setChild(null);
    field.current?.focus();
  };

  /* 选择 */

  const choose = (item: MenuItem | undefined, index = active, newTab = false) => {
    if (!item) return;
    if (item.menu) return void openChild(item, index, true);
    if (newTab && item.href) {
      closeMenu();
      return void openTab(item.href);
    }
    if (!item.stay) closeMenu();
    item.run?.();
    if (item.stay) refresh();
  };
  const move = (step: number) => {
    if (!shown.length) return;
    const next = active < 0 && step < 0 ? shown.length - 1 : active + step;
    // 网格里上下移动到头就停住，其他循环。
    if (Math.abs(step) > 1 && !shown[next]) return;
    const index = (next + shown.length) % shown.length;
    setActive(index);
    scrollTo(index);
  };
  /** 条目读完之前按下的回车，读完再执行。 */
  const waiting = useRef(false);
  useLayoutEffect(() => {
    if (!ready || !waiting.current) return;
    waiting.current = false;
    choose(shown[active]);
  }, [ready]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const item = shown[active];
    const name = keyName(event.nativeEvent);
    const empty = text === "";
    const digit = empty && /^\d$/.test(name) && shown.find((i) => i.digit === Number(name));
    const direct = plain && shown.find((i) => i.shortcut === name);
    if (event.key === "ArrowDown") move(grid ?? 1);
    else if (event.key === "ArrowUp") move(-(grid ?? 1));
    else if (grid && event.key === "ArrowRight") move(1);
    else if (grid && event.key === "ArrowLeft") move(-1);
    else if (event.key === "Enter" && !ready) waiting.current = text.trim() !== "";
    else if (event.key === "Enter") choose(item, active, event.metaKey || event.ctrlKey);
    else if (event.key === "ArrowRight" && empty && item?.menu) choose(item);
    else if (digit) choose(digit);
    else if (direct) choose(direct, shown.indexOf(direct));
    else if (back && place && empty && ["ArrowLeft", "Escape"].includes(event.key)) back();
    else if (back && !place && empty && event.key === "Backspace") back();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const listProps = {
    id: listId,
    role: plain ? "menu" : "listbox",
    "aria-label": placeholder,
  };
  const activeId = active < 0 ? undefined : `${listId}-${active}`;
  return (
    <>
      <div
        ref={root}
        className={["menu-panel", place && "child", plain && "plain"].filter(Boolean).join(" ")}
        onPointerEnter={() => place && !entered && field.current?.focus()}
      >
        {!plain && (
          <div className="menu-input">
            <input
              ref={field as React.RefObject<HTMLInputElement>}
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={activeId}
              aria-label={placeholder}
              placeholder={placeholder}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setActive(0);
                waiting.current = false;
              }}
              onKeyDown={onKeyDown}
            />
            {hint && <kbd>{hint}</kbd>}
          </div>
        )}
        {head?.(refresh)}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: 角色在 listProps 中 */}
        <div
          // 点选后焦点留在输入框，可接着输入。
          onMouseDown={(event) => event.preventDefault()}
          {...listProps}
          {...(grid && { className: "grid", style: { "--columns": grid } as CSSProperties })}
          {...(plain && {
            ref: field as React.RefObject<HTMLDivElement>,
            tabIndex: -1,
            "aria-activedescendant": activeId,
            onKeyDown,
          })}
        >
          {shown.map((item, index) => {
            const { section } = item;
            const starts = section !== shown[index - 1]?.section;
            return (
              <Fragment key={item.key}>
                {starts && typeof section === "string" && section && (
                  <h3 className="menu-section">{section}</h3>
                )}
                {starts && index > 0 && typeof section === "number" && <hr />}
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: 键盘操作在输入框或列表上处理 */}
                {/* biome-ignore lint/a11y/noStaticElementInteractions: 角色由 plain 决定 */}
                <div
                  id={`${listId}-${index}`}
                  role={plain ? "menuitem" : "option"}
                  {...(!plain && { "aria-selected": item.selected ?? false })}
                  {...(item.menu && !push && { "aria-haspopup": true })}
                  className={[
                    "option",
                    index === active && "active",
                    item.dim && "dim",
                    item.danger && "danger",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  {...(grid && { "aria-label": item.label, title: item.label })}
                  onPointerMove={(event) => hover(event, item, index)}
                  onClick={(event) => choose(item, index, event.metaKey || event.ctrlKey)}
                >
                  {item.icon && <span className="option-icon">{item.icon}</span>}
                  {!grid && (
                    <span className="grow truncate">
                      {item.label}
                      {item.detail && <span className="muted"> {item.detail}</span>}
                    </span>
                  )}
                  {item.end}
                  {item.selected && !grid && <span aria-hidden>✓</span>}
                  {item.hint && <kbd>{item.hint}</kbd>}
                  {item.digit !== undefined && <kbd>{item.digit}</kbd>}
                  {item.menu && plain && <ChevronRight className="chevron" />}
                </div>
              </Fragment>
            );
          })}
          {ready && shown.length === 0 && !footer && words.length > 0 && (
            <p className="menu-none">{tr("没有结果", "No results")}</p>
          )}
        </div>
        {footer && !words.length && footer(closeMenu)}
      </div>
      {child && (
        <div
          ref={childBox}
          onPointerEnter={() => {
            clearTimeout(wanted.current);
            setActive(shown.findIndex((item) => item.key === child.item.key));
          }}
        >
          <Panel key={child.item.key} menu={child.menu} place={child} back={leaveChild} />
        </div>
      )}
    </>
  );
}
