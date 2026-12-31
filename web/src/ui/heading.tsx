import { ArrowDown, ArrowUp } from "lucide-react";
import type { Sort } from "../../../src/contract/index.ts";

type Sorted<F> = { field: F; direction: Sort["direction"] };
const OPPOSITE = { asc: "desc", desc: "asc" } as const;

export const sortState = <F,>(sort: Sorted<F> | null | undefined, field: F | undefined) => {
  if (field === undefined || sort?.field !== field) return undefined;
  return sort.direction === "asc" ? "ascending" : "descending";
};

/** 点一下排序，再点反向，第三次恢复默认次序。不能排序的只有名称。 */
export function SortHeading<F extends string>({
  name,
  field,
  sort,
  falling,
  onChange,
}: {
  name: string;
  field: F | undefined;
  sort: Sorted<F> | null | undefined;
  /** 第一次点时从大到小、从近到远的。 */
  falling: readonly F[];
  onChange: (sort: Sorted<F> | null) => void;
}) {
  if (!field) return name;
  const first = falling.includes(field) ? "desc" : "asc";
  const own = sort?.field === field ? sort.direction : null;
  const next = own === null ? first : own === first ? OPPOSITE[first] : null;
  return (
    <button
      type="button"
      className="bare"
      onClick={() => onChange(next && { field, direction: next })}
    >
      {name}
      {own === "asc" && <ArrowUp />}
      {own === "desc" && <ArrowDown />}
    </button>
  );
}
