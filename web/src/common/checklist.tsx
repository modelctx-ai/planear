import { type ComponentProps, createContext, useContext, useMemo, useRef, useState } from "react";
import type { ExtraProps } from "react-markdown";
import { type ChecklistItem, checklistOf, withMark } from "../../../src/contract/checklist.ts";
import type { OperationInput } from "../../../src/contract/index.ts";
import { write } from "../lib/api.ts";
import { attempt } from "../ui/overlay.tsx";

/** 正文属于哪个对象的哪一栏。给出时清单可直接勾选。 */
export type ChecklistTarget = Pick<OperationInput<"text.check">, "target" | "field">;

interface Tick {
  text: string;
  nth: number;
  checked: boolean;
  saved: boolean;
}
const same = (a: { text: string; nth: number }, b: { text: string; nth: number }) =>
  a.text === b.text && a.nth === b.nth;

/** 点击后立即显示，服务端只改这一项。保存失败时恢复原样。 */
export function useChecklist(text: string, target: ChecklistTarget | undefined) {
  const items = useMemo(() => checklistOf(text), [text]);
  const [ticks, setTicks] = useState<Tick[]>([]);
  const [seen, setSeen] = useState(text);
  /** 逐个保存，快速点两下时以后一下为准。 */
  const saving = useRef<Promise<unknown>>(Promise.resolve());

  // 新的正文到达后，只保留它还没有反映的勾选。
  if (seen !== text) {
    setSeen(text);
    setTicks((all) =>
      all.filter((t) => !t.saved && items.some((i) => same(i, t) && i.checked !== t.checked)),
    );
  }

  const toggle =
    target &&
    (({ text: item, nth }: ChecklistItem, checked: boolean) => {
      const tick: Tick = { text: item, nth, checked, saved: false };
      setTicks((all) => [...all.filter((t) => !same(t, tick)), tick]);
      saving.current = saving.current.then(async () => {
        const saved = await attempt(() => write("text.check", { ...target, item, nth, checked }));
        setTicks((all) =>
          saved
            ? all.map((t) => (t === tick ? { ...t, saved } : t))
            : all.filter((t) => t !== tick),
        );
      });
    });
  const shown = ticks.reduce((current, tick) => {
    const item = items.find((i) => same(i, tick));
    return item ? withMark(current, item, tick.checked) : current;
  }, text);
  return { shown, list: { items, toggle } };
}

type List = ReturnType<typeof useChecklist>["list"];
export const Checklist = createContext<List | null>(null);
const CurrentItem = createContext<ChecklistItem | undefined>(undefined);

export function ListItem({ node, children, ...rest }: ComponentProps<"li"> & ExtraProps) {
  const start = node?.position?.start.offset;
  const item = useContext(Checklist)?.items.find((i) => i.start === start);
  return (
    <li {...rest}>
      <CurrentItem value={item}>{children}</CurrentItem>
    </li>
  );
}

export function Checkbox({ checked }: ComponentProps<"input"> & ExtraProps) {
  const list = useContext(Checklist);
  const item = useContext(CurrentItem);
  return (
    <input
      // 上方插入新项时不沿用方框，按下途中不会变成勾选另一项。
      key={item && `${item.nth} ${item.text}`}
      type="checkbox"
      checked={checked ?? false}
      disabled={!item || !list?.toggle}
      aria-label={item?.text}
      onChange={(event) => item && list?.toggle?.(item, event.target.checked)}
    />
  );
}
