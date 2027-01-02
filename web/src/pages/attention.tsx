import { type ReactNode, useEffect, useState } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Count, Issue } from "../../../src/contract/index.ts";
import { DeliveryCard, DeliveryOutcome } from "../issue/delivery.tsx";
import { useIssueKeys } from "../issue/menu.tsx";
import { Peek, usePeeking } from "../issue/peek.tsx";
import { QuestionCard } from "../issue/question.tsx";
import { IssueRow } from "../issue/row.tsx";
import { useSequence } from "../issue/sequence.ts";
import { useIssues, useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { openTab } from "../lib/tabs.ts";
import { pointAt, useKeys } from "../ui/keys.ts";
import { findShown } from "../ui/screen.ts";

const SHOWN = 5;
/** 处理完的在原位多留这么久，看得到结果。 */
const LINGER = 5000;

interface Row {
  key: string;
  issue: Issue;
  /** 已经处理完，等着移走。 */
  gone: boolean;
}
interface GroupProps {
  name: string;
  count: Count;
  /** 直接在行下处理的内容。active 时接受快捷键。 */
  detail?: (issue: Issue, active: boolean) => ReactNode;
  trailing?: (issue: Issue) => ReactNode;
}

/** 刚离开列表的留在原来的位置。 */
function useLingering(name: string, items: Issue[], on: boolean) {
  const [rows, setRows] = useState<Row[]>([]);
  const [seen, setSeen] = useState(items);
  const changed = seen.length !== items.length || seen.some((issue, at) => issue !== items[at]);
  if (changed) {
    const next = items
      .slice(0, SHOWN)
      .map((issue) => ({ key: `${name} ${issue.id}`, issue, gone: false }));
    for (const [at, row] of rows.entries()) {
      if (on && !items.some(({ id }) => id === row.issue.id))
        next.splice(at, 0, { ...row, gone: true });
    }
    setSeen(items);
    setRows(next);
  }
  return { rows, drop: (key: string) => setRows((all) => all.filter((row) => row.key !== key)) };
}

function useGroup(group: GroupProps) {
  const { count, name, detail } = group;
  const { items } = useIssues(count.filter, [], count.count > 0);
  return { ...group, ...useLingering(name, count.count ? items : [], detail !== undefined) };
}
type Group = ReturnType<typeof useGroup>;

/** 等着处理的各组，可以只用键盘连续处理。 */
export function Attention({ groups }: { groups: [GroupProps, GroupProps, ...GroupProps[]] }) {
  // 组数固定，每次按同样的次序读取。
  const all = groups.map(useGroup);
  const order = all.flatMap(({ rows }) => rows.filter((row) => !row.gone));
  useSequence(order.map(({ issue }) => issue));
  const [at, setAt] = useState<{ key: string; index: number } | null>(null);
  // 当前行处理完后落到下一条。
  const active =
    at && (order.find(({ key }) => key === at.key) ?? order[Math.min(at.index, order.length - 1)]);
  const activate = (row: Row) => {
    if (row.key !== at?.key) setAt({ key: row.key, index: order.indexOf(row) });
  };
  const elementOf = (row: Row) => findShown(`[data-row="${row.key}"]`);
  const step = (by: number) => {
    const index = active ? order.indexOf(active) + by : 0;
    const next = order[Math.max(0, Math.min(order.length - 1, index))];
    if (!next) return;
    activate(next);
    elementOf(next)?.scrollIntoView({ block: "nearest" });
  };
  const [peeking, peek, unpeek] = usePeeking();
  useKeys({
    j: () => step(1),
    ArrowDown: () => step(1),
    k: () => step(-1),
    ArrowUp: () => step(-1),
    Enter: () => active && navigate(issuePath(active.issue)),
    "mod+Enter": () => active && openTab(issuePath(active.issue), true),
    Space: (event) => active && peek(event),
    Escape: unpeek,
  });
  useIssueKeys(active ? [active.issue] : [], () => (active ? elementOf(active) : null));
  return (
    <>
      {all.map((group) => (
        <GroupSection key={group.name} group={group} activeKey={active?.key} onActive={activate} />
      ))}
      {peeking && active && <Peek id={active.issue.id} close={unpeek} />}
    </>
  );
}

function GroupSection({
  group: { name, count, rows, drop, detail, trailing },
  activeKey,
  onActive,
}: {
  group: Group;
  activeKey: string | undefined;
  onActive: (row: Row) => void;
}) {
  if (!count.count && !rows.length) return null;
  const rest = count.count - rows.filter((row) => !row.gone).length;
  const query = JSON.stringify({ filter: count.filter });
  return (
    <section className="attention">
      <h2 className="group">
        {name}
        {count.count > 0 && <span className="count">{count.count}</span>}
      </h2>
      {rows.map((row) => {
        const active = row.key === activeKey;
        return (
          <div
            key={row.key}
            data-row={row.key}
            className={row.gone ? "gone" : undefined}
            onPointerMove={row.gone ? undefined : () => pointAt(!active, () => onActive(row))}
          >
            <IssueRow issue={row.issue} active={active} trailing={trailing?.(row.issue)} />
            {detail?.(row.issue, active)}
            {row.gone && <Leave after={() => drop(row.key)} />}
          </div>
        );
      })}
      {rows.length > 0 && rest > 0 && (
        <Link className="rest" href={`/issues?q=${encodeURIComponent(query)}`}>
          {tr(`另外 ${rest} 条`, `${rest} more`)}
        </Link>
      )}
    </section>
  );
}

function Leave({ after }: { after: () => void }) {
  // 只在出现时计时一次。
  useEffect(() => {
    const timer = setTimeout(after, LINGER);
    return () => clearTimeout(timer);
  }, []);
  return null;
}

/** 只留打开本页后还等着处理的，处理后仍显示结果。 */
function useMet<T extends { id: string }>(items: T[] | undefined, waiting: (item: T) => boolean) {
  const [met] = useState(() => new Set<string>());
  for (const item of items ?? []) if (waiting(item)) met.add(item.id);
  return items?.filter((item) => met.has(item.id)) ?? [];
}

export function OpenQuestions({ issue, active }: { issue: Issue; active: boolean }) {
  const { data } = useRead("issue.get", { issue: issue.id });
  const questions = useMet(data?.questions, ({ state }) => state === "open");
  const first = questions.find(({ state }) => state === "open");
  return questions.map((q) => (
    <QuestionCard key={q.id} question={q} keyed={active && q === first} />
  ));
}

export function PendingDelivery({ issue, active }: { issue: Issue; active: boolean }) {
  const { data } = useRead("issue.get", { issue: issue.id });
  const deliveries = useMet(data?.deliveries, ({ state }) => state === "pending");
  return deliveries.map((d) =>
    data && d.state === "pending" ? (
      <DeliveryCard
        key={d.id}
        issue={data}
        delivery={d}
        acceptance={data.acceptance}
        keyed={active}
      />
    ) : (
      <DeliveryOutcome key={d.id} delivery={d} />
    ),
  );
}
