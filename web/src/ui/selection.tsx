import { Check, Ellipsis, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../lib/i18n.ts";
import { IconButton } from "./controls.tsx";

/** 全选时至多选这么多，与一次能改的条数一致。 */
export const MOST = 200;

/** 任务与项目列表共用的多选。order 为显示的次序，同一条可出现多次。 */
export function usePicked<T extends { id: string }>(order: T[]) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [last, setLast] = useState<string | null>(null);
  return {
    picked,
    chosen: [...new Map(order.map((item) => [item.id, item])).values()].filter(({ id }) =>
      picked.has(id),
    ),
    clear: () => setPicked(new Set()),
    pickAll: () => setPicked(new Set([...new Set(order.map(({ id }) => id))].slice(0, MOST))),
    /** range 为真时选到上次选的那一条，否则切换。 */
    pick: ({ id }: T, range: boolean) => {
      const next = new Set(picked);
      const from = range ? order.findIndex((item) => item.id === last) : -1;
      if (from >= 0) {
        const to = order.findIndex((item) => item.id === id);
        for (const item of order.slice(Math.min(from, to), Math.max(from, to) + 1))
          next.add(item.id);
      } else if (!next.delete(id)) next.add(id);
      setPicked(next);
      setLast(id);
    },
    /** 连同已选的一起选中，用于按住 ⇧ 移动。 */
    add: (...items: (T | null | undefined)[]) => {
      setPicked(new Set([...picked, ...items.flatMap((item) => item?.id ?? [])]));
      setLast(items.at(-1)?.id ?? null);
    },
  };
}

/** 行首的复选框，悬停或已选时出现。按住 ⇧ 选到这一行。 */
export const Pick = ({
  name,
  picked,
  onPick,
}: {
  name: string;
  picked: boolean;
  onPick: (range: boolean) => void;
}) => (
  // biome-ignore lint/a11y/useSemanticElements: 外观随主题，点击时不移走焦点
  <button
    type="button"
    role="checkbox"
    className="pick"
    aria-checked={picked}
    aria-label={tr(`选择 ${name}`, `Select ${name}`)}
    tabIndex={-1}
    onMouseDown={(event) => event.preventDefault()}
    onClick={(event) => {
      event.stopPropagation();
      onPick(event.shiftKey);
    }}
  >
    <Check />
  </button>
);

export interface BulkAction {
  key: string;
  name: string;
  icon: ReactNode;
  run: (anchor: Element) => unknown;
}
/** 选中后浮在底部的操作条。 */
export const SelectionBar = ({
  count,
  actions,
  more,
  clear,
}: {
  count: string;
  actions: BulkAction[];
  more?: (anchor: Element) => unknown;
  clear: () => void;
}) =>
  createPortal(
    <div className="selection" role="toolbar" aria-label={tr("批量操作", "Bulk actions")}>
      <span className="selection-count">{count}</span>
      {actions.map(({ key, name, icon, run }) => (
        <button
          key={key}
          type="button"
          className="quiet"
          aria-label={name}
          onClick={(event) => void run(event.currentTarget)}
        >
          {icon} <span>{name}</span>
        </button>
      ))}
      {more && (
        <IconButton
          label={tr("更多操作", "More actions")}
          onClick={(event) => void more(event.currentTarget)}
        >
          <Ellipsis />
        </IconButton>
      )}
      <IconButton label={tr("取消选择", "Clear selection")} onClick={clear}>
        <X />
      </IconButton>
    </div>,
    document.body,
  );
