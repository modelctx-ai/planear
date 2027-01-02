import { Plus, Search, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Sort } from "../../../src/contract/index.ts";
import { shortDate } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { useKeys } from "./keys.ts";
import { attempt } from "./overlay.tsx";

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
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled={rest.disabled}
      className={rest.className ? `icon ${rest.className}` : "icon"}
      aria-label={label}
      aria-pressed={rest.pressed}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** 日期按界面语言显示，点开选择；直接键入时换成浏览器的分段输入。 */
export function DateInput({
  label,
  empty,
  value,
  defaultValue = "",
  onChange,
  ...rest
}: {
  label: string;
  /** 没有日期时显示的文字。 */
  empty: string;
  /** 给出时由外部控制，否则随表单提交。 */
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  required?: boolean;
  min?: string | undefined;
}) {
  const [own, setOwn] = useState(defaultValue);
  const [typing, setTyping] = useState(false);
  const current = typing ? own : (value ?? own);
  // 键入途中的年份还不完整，写完才算数。
  const commit = () => {
    if (typing && own !== value) onChange?.(own);
    setTyping(false);
  };
  return (
    <span className={typing ? "date typing" : "date"}>
      <input
        type="date"
        aria-label={label}
        title={label}
        value={current}
        {...rest}
        onChange={(event) => {
          setOwn(event.target.value);
          if (!typing) onChange?.(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          else if (!typing && /^(\d|Arrow|Backspace|Delete)/.test(event.key)) {
            setOwn(current);
            setTyping(true);
          }
        }}
        onBlur={commit}
      />
      <span className={current ? undefined : "muted"} aria-hidden>
        {current ? shortDate(new Date(`${current}T00:00:00`)) : empty}
      </span>
    </span>
  );
}

/** 工具栏上的「显示」按钮与面板，内容由各页面给出。 */
export function DisplayPanel({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDialogElement>(null);
  useKeys({ "shift+v": () => setOpen(true) });
  useLayoutEffect(() => {
    const element = box.current;
    const at = root.current?.getBoundingClientRect();
    if (!open || !element || !at) return;
    element.showModal();
    element.style.top = `${at.bottom + 6}px`;
    element.style.left = `${Math.max(8, at.right - element.offsetWidth)}px`;
  }, [open]);
  return (
    <div ref={root}>
      <IconButton label={tr("显示", "Display")} pressed={open} onClick={() => setOpen(true)}>
        <SlidersHorizontal />
      </IconButton>
      {open && (
        <dialog
          ref={box}
          className="menu anchored panel"
          aria-label={tr("显示", "Display")}
          onClose={() => setOpen(false)}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => event.target === event.currentTarget && setOpen(false)}
        >
          <div>{children}</div>
        </dialog>
      )}
    </div>
  );
}

export function Segments<K extends string>({
  options,
  value,
  onChange,
}: {
  options: Partial<Record<K, readonly [name: string, icon: ReactNode]>>;
  value: K;
  onChange: (value: K) => void;
}) {
  return (
    <div className="segments">
      {(Object.keys(options) as K[]).map((key) => (
        <button key={key} type="button" aria-pressed={key === value} onClick={() => onChange(key)}>
          {options[key]?.[1]} {options[key]?.[0]}
        </button>
      ))}
    </div>
  );
}

export function Choice({
  label,
  value,
  options,
  onChange,
  children,
}: {
  label: string;
  value: string;
  options: [value: string, name: string][];
  onChange: (value: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="setting">
      <span className="grow">{label}</span>
      {children}
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="setting">
      <span className="grow">{label}</span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function Chips<K extends string>({
  label = tr("显示属性", "Display properties"),
  names,
  chosen,
  onChange,
}: {
  label?: string;
  names: Record<K, string>;
  chosen: ReadonlySet<string>;
  onChange: (chosen: K[]) => void;
}) {
  const keys = Object.keys(names) as K[];
  return (
    <fieldset className="chips" aria-label={label}>
      {keys.map((key) => (
        <button
          key={key}
          type="button"
          className="chip"
          aria-pressed={chosen.has(key)}
          onClick={() => onChange(keys.filter((k) => chosen.has(k) !== (k === key)))}
        >
          {names[key]}
        </button>
      ))}
    </fieldset>
  );
}

/** 排序字段与方向。sort 为空时用默认次序。 */
export function SortChoice<F extends string>({
  names,
  sort,
  ascending,
  onChange,
}: {
  names: Record<F, string>;
  sort: { field: F; direction: Sort["direction"] } | undefined;
  /** 默认升序的字段，其余默认降序。 */
  ascending: NoInfer<F>[];
  onChange: (sort: { field: F; direction: Sort["direction"] } | null) => void;
}) {
  return (
    <Choice
      label={tr("排序", "Ordering")}
      value={sort?.field ?? ""}
      options={[["", tr("默认", "Default")], ...(Object.entries(names) as [string, string][])]}
      onChange={(key) => {
        const field = key as F;
        const direction = ascending.includes(field) ? "asc" : "desc";
        onChange(key ? { field, direction } : null);
      }}
    >
      {sort && (
        <button
          type="button"
          className="quiet"
          onClick={() =>
            onChange({ ...sort, direction: sort.direction === "asc" ? "desc" : "asc" })
          }
        >
          {sort.direction === "asc" ? tr("升序", "Ascending") : tr("降序", "Descending")}
        </button>
      )}
    </Choice>
  );
}

/** 直接在原处改，回车或离开即保存，Esc 放弃。被拒绝时恢复原值。 */
export function Inline({
  label,
  value,
  save,
  required = false,
  ...rest
}: {
  label: string;
  value: string;
  save: (value: string) => Promise<unknown>;
  required?: boolean;
  type?: string;
  list?: string;
  min?: number;
  placeholder?: string;
}) {
  return (
    <input
      key={value}
      className="inline"
      aria-label={label}
      defaultValue={value}
      {...rest}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") event.currentTarget.value = value;
        if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
      }}
      onBlur={async (event) => {
        const field = event.currentTarget;
        const next = field.value.trim();
        if (next === value) return;
        const saved = !(required && !next) && (await attempt(() => save(next)));
        if (!saved) field.value = value;
      }}
    />
  );
}

/** 页头和工具条里的查找框。 */
export const SearchField = ({
  label,
  placeholder = tr("查找", "Find"),
  value,
  onChange,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
}) => (
  <label className="search">
    <Search />
    <input
      type="search"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  </label>
);

/** 输入名称后回车新增，可连续添加。 */
export function AddLine({
  label,
  add,
  autoFocus = false,
  onLeave,
}: {
  label: string;
  add: (name: string) => Promise<unknown>;
  autoFocus?: boolean;
  onLeave?: () => void;
}) {
  return (
    <form
      className="line"
      onSubmit={async (event) => {
        event.preventDefault();
        const field = event.currentTarget.elements.namedItem("name") as HTMLInputElement;
        const name = field.value.trim();
        if (name && (await attempt(() => add(name)))) field.value = "";
      }}
    >
      <Plus className="muted" />
      <input
        name="name"
        className="inline"
        aria-label={label}
        placeholder={label}
        autoFocus={autoFocus}
        onBlur={(event) => !event.target.value.trim() && onLeave?.()}
        onKeyDown={(event) => event.key === "Escape" && onLeave?.()}
      />
    </form>
  );
}

/** 过长时先显示三行，点开看全文。样式只在首页的卡片中截断。 */
export function Clamp({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const { current } = box;
    if (!current || open) return;
    const watch = new ResizeObserver(() =>
      setLong(current.scrollHeight > current.clientHeight + 4),
    );
    watch.observe(current);
    return () => watch.disconnect();
  }, [open]);
  return (
    <>
      <div ref={box} className={`clamp${open ? " open" : ""}${long ? " long" : ""}`}>
        {children}
      </div>
      {long && !open && (
        <button type="button" className="quiet more-text" onClick={() => setOpen(true)}>
          {tr("展开", "Show more")}
        </button>
      )}
    </>
  );
}
