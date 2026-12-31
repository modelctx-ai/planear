import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronRight, CircleAlert, Footprints } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { Link, useSearch } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type {
  OperationUsage,
  QueryInput,
  Sort,
  Trace,
  TraceCall,
  TraceStep,
} from "../../../src/contract/index.ts";
import { read, useRead } from "../lib/api.ts";
import { dateOf } from "../lib/date.ts";
import { REGION, tr } from "../lib/i18n.ts";
import { issuePath, tracePath } from "../lib/paths.ts";
import { Avatar, Time } from "../ui/bits.tsx";
import { Segments } from "../ui/controls.tsx";
import { SortHeading, sortState } from "../ui/heading.tsx";
import { Crumbs, Empty, Failed, Loading, PageHeader, Tabs } from "../ui/page.tsx";

const compact = new Intl.NumberFormat(REGION, { notation: "compact", maximumFractionDigits: 1 });
const size = (chars: number) => (
  <span title={tr(`${chars} 字符`, `${chars} characters`)}>{compact.format(chars)}</span>
);
const duration = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  if (ms < 1000) return `${ms} ms`;
  if (minutes < 1) return tr(`${Math.round(ms / 1000)} 秒`, `${Math.round(ms / 1000)}s`);
  if (minutes < 60) return tr(`${minutes} 分钟`, `${minutes}m`);
  const hours = Math.round(minutes / 6) / 10;
  if (hours < 24) return tr(`${hours} 小时`, `${hours}h`);
  return tr(`${Math.round(hours / 24)} 天`, `${Math.round(hours / 24)}d`);
};
const titleOf = ({ member, name, session }: Trace) =>
  `${member.name} / ${name ?? session?.slice(0, 8) ?? tr("未说明会话", "no session")}`;

const More = ({ show, next }: { show: boolean; next: () => unknown }) =>
  show && (
    <button type="button" className="quiet more" onClick={() => void next()}>
      {tr("更多", "Show more")}
    </button>
  );

/** 会话列表，由近到远。 */
export function Sessions({ member }: { member?: string }) {
  const { data, error, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ["trace.list", member],
    queryFn: ({ pageParam }) =>
      read("trace.list", { ...(member && { member }), ...(pageParam && { cursor: pageParam }) }),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor,
  });
  const traces = data?.pages.flatMap((page) => page.items);
  return (
    <>
      <Loading error={error} done={traces !== undefined} />
      {traces?.length === 0 && (
        <Empty icon={<Footprints />}>{tr("还没有 Agent 的轨迹", "No agent traces yet")}</Empty>
      )}
      {traces && traces.length > 0 && (
        <div className="table traces">
          <table>
            <thead>
              <tr>
                <th scope="col">{tr("会话", "Session")}</th>
                <th scope="col" data-column="issues">
                  {tr("任务", "Issues")}
                </th>
                <th scope="col">{tr("调用", "Calls")}</th>
                <th scope="col">{tr("出错", "Failed")}</th>
                <th scope="col" data-column="size">
                  {tr("返回字符", "Characters")}
                </th>
                <th scope="col" data-column="time">
                  {tr("历时", "Duration")}
                </th>
                <th scope="col">{tr("最近", "Last")}</th>
              </tr>
            </thead>
            <tbody>
              {traces.map((trace) => (
                <tr key={trace.id}>
                  <td>
                    <Link href={tracePath(trace.id)} className="trace-name">
                      <Avatar member={trace.member} />
                      <span className="truncate cell-title">{titleOf(trace)}</span>
                    </Link>
                  </td>
                  <td data-column="issues">
                    <Issues issues={trace.issues} />
                  </td>
                  <td>{trace.calls}</td>
                  <td className={trace.failures ? "failed" : "muted"}>{trace.failures}</td>
                  <td data-column="size">{size(trace.chars)}</td>
                  <td data-column="time">
                    {duration(Date.parse(trace.lastAt) - Date.parse(trace.startedAt))}
                  </td>
                  <td>
                    <Time at={trace.lastAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <More show={hasNextPage} next={fetchNextPage} />
    </>
  );
}

const SHOWN = 3;
const Issues = ({ issues }: { issues: Trace["issues"] }) => (
  <span className="trace-issues">
    {issues.slice(0, SHOWN).map(({ identifier, title }) => (
      <Link key={identifier} href={issuePath({ identifier })} title={title} className="identifier">
        {identifier}
      </Link>
    ))}
    {issues.length > SHOWN && <span className="muted">+{issues.length - SHOWN}</span>}
  </span>
);

const DAYS: Record<"1" | "7" | "30", readonly [string, null]> = {
  1: [tr("1 天", "1 day"), null],
  7: [tr("7 天", "7 days"), null],
  30: [tr("30 天", "30 days"), null],
};
type Range = keyof typeof DAYS;

/** 全部会话，以及跨会话的操作和错误汇总。 */
export function Traces({ tab }: { tab?: string | undefined }) {
  const [days, setDays] = useState<Range>("7");
  return (
    <>
      <PageHeader
        title={<h1>{tr("轨迹", "Traces")}</h1>}
        tabs={
          <Tabs
            label={tr("轨迹", "Traces")}
            items={[
              { href: "/traces", name: tr("会话", "Sessions"), exact: true },
              { href: "/traces/operations", name: tr("操作", "Operations") },
              { href: "/traces/failures", name: tr("错误", "Failures") },
            ]}
          />
        }
        tools={tab && <Segments options={DAYS} value={days} onChange={setDays} />}
      />
      {tab === "operations" ? (
        <Operations days={Number(days)} />
      ) : tab === "failures" ? (
        <Failures days={Number(days)} />
      ) : (
        <Sessions />
      )}
    </>
  );
}

type Column = Exclude<keyof OperationUsage, "operation" | "maxChars">;
const COLUMNS: Record<Column, string> = {
  count: tr("次数", "Count"),
  failures: tr("出错", "Failed"),
  repeats: tr("重复", "Repeated"),
  averageChars: tr("平均字符", "Avg. characters"),
  chars: tr("合计字符", "Total characters"),
  averageMs: tr("平均耗时", "Avg. time"),
};
const NAMES = Object.keys(COLUMNS) as Column[];

const callsPath = (filter: Record<string, string>) =>
  `/traces/calls?${new URLSearchParams(filter)}`;

function Operations({ days }: { days: number }) {
  const { data, error } = useRead("trace.stats", { days });
  const [sort, setSort] = useState<{ field: Column; direction: Sort["direction"] } | null>(null);
  const { field, direction } = sort ?? { field: "chars", direction: "desc" };
  const rows = data?.operations.toSorted(
    (a, b) => (a[field] - b[field]) * (direction === "asc" ? 1 : -1),
  );
  if (!rows) return <Loading error={error} />;
  if (!rows.length) return <Quiet />;
  return (
    <div className="table traces">
      <table>
        <thead>
          <tr>
            <th scope="col">{tr("操作", "Operation")}</th>
            {NAMES.map((name) => (
              <th
                key={name}
                scope="col"
                data-column={name}
                aria-sort={sortState({ field, direction }, name)}
              >
                <SortHeading
                  name={COLUMNS[name]}
                  field={name}
                  sort={{ field, direction }}
                  falling={NAMES}
                  onChange={setSort}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.operation}>
              <td>
                <Link href={callsPath({ operation: row.operation })} className="cell-title">
                  {row.operation}
                </Link>
              </td>
              {NAMES.map((name) => (
                <td
                  key={name}
                  data-column={name}
                  className={!row[name] ? "muted" : name === "failures" ? "failed" : undefined}
                >
                  {name === "chars" || name === "averageChars"
                    ? size(row[name])
                    : name === "averageMs"
                      ? duration(row[name])
                      : row[name]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Quiet = () => (
  <Empty icon={<Footprints />}>{tr("这段时间没有调用", "No calls in this period")}</Empty>
);

function Failures({ days }: { days: number }) {
  const { data, error } = useRead("trace.stats", { days });
  if (!data) return <Loading error={error} />;
  if (!data.failures.length)
    return (
      <Empty icon={<Footprints />}>{tr("这段时间没有出错", "Nothing failed in this period")}</Empty>
    );
  return (
    <div className="table traces failures">
      <table>
        <thead>
          <tr>
            <th scope="col">{tr("操作", "Operation")}</th>
            <th scope="col" data-column="message">
              {tr("说明", "Message")}
            </th>
            <th scope="col">{tr("次数", "Count")}</th>
            <th scope="col">{tr("会话", "Sessions")}</th>
            <th scope="col" data-column="time">
              {tr("最近", "Last")}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.failures.map(({ operation, code, message, count, traces, lastAt }) => (
            <tr key={`${operation} ${code} ${message}`}>
              <td>
                <Link href={callsPath({ operation, code })} className="cell-title">
                  {operation}
                </Link>
              </td>
              <td data-column="message" title={message}>
                <span className="failed">{code}</span> {message}
              </td>
              <td>{count}</td>
              <td>{traces}</td>
              <td data-column="time">
                <Time at={lastAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const root = <Link href="/traces">{tr("轨迹", "Traces")}</Link>;

/** 一个会话从头到尾的调用。 */
export function TracePage({ id }: { id: string }) {
  const { data, error } = useRead("trace.list", { trace: id });
  const [failed, setFailed] = useState(false);
  const trace = data?.items[0];
  if (!trace) return <Loading error={error} page />;
  return (
    <>
      <PageHeader
        title={
          <Crumbs>
            {root}
            <h1>{titleOf(trace)}</h1>
          </Crumbs>
        }
        actions={
          trace.failures > 0 && (
            <button
              type="button"
              className="chip"
              aria-pressed={failed}
              onClick={() => setFailed(!failed)}
            >
              <CircleAlert className="failed" /> {tr("出错", "Failed")} {trace.failures}
            </button>
          )
        }
      />
      <div className="trace">
        <p className="trace-facts">
          {trace.client && <span>{trace.client}</span>}
          <span>{new Date(trace.startedAt).toLocaleString(REGION)}</span>
          <span>{duration(Date.parse(trace.lastAt) - Date.parse(trace.startedAt))}</span>
          <span>{tr(`${trace.calls} 次调用`, `${trace.calls} calls`)}</span>
          <span>
            {size(trace.chars)} {tr("字符", "characters")}
          </span>
          <Issues issues={trace.issues} />
        </p>
        <Calls filter={{ trace: trace.id, failed }} />
      </div>
    </>
  );
}

/** 跨会话的调用：某条任务的按时间顺序，某个操作的由近到远。 */
export function TraceCalls() {
  const params = new URLSearchParams(useSearch());
  const filter = Object.fromEntries(
    ["issue", "operation", "code"].flatMap((name) => {
      const value = params.get(name);
      return value ? [[name, value]] : [];
    }),
  ) as { issue?: string; operation?: string; code?: string };
  return (
    <>
      <PageHeader
        title={
          <Crumbs>
            {filter.issue ? (
              <Link href={issuePath({ identifier: filter.issue })}>{filter.issue}</Link>
            ) : (
              root
            )}
            <h1>
              {[filter.operation, filter.code].filter(Boolean).join(" · ") ||
                tr("Agent 轨迹", "Agent trace")}
            </h1>
          </Crumbs>
        }
      />
      <div className="trace">
        <Calls key={params.toString()} filter={{ ...filter, newestFirst: !filter.issue }} across />
      </div>
    </>
  );
}

const GAP = 60_000;

function Calls({
  filter,
  across = false,
}: {
  filter: QueryInput<"trace.calls">;
  across?: boolean;
}) {
  const { data, error, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ["trace.calls", filter],
    queryFn: ({ pageParam }) =>
      read("trace.calls", { ...filter, limit: 100, ...(pageParam && { cursor: pageParam }) }),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor,
  });
  const calls = data?.pages.flatMap((page) => page.items);
  // 相邻的调用才说得上间隔。
  const continuous = !filter.failed && !filter.newestFirst;
  return (
    <>
      <Failed error={error} />
      {calls?.length === 0 && <Empty icon={<Footprints />}>{tr("没有调用", "No calls")}</Empty>}
      <ol className="trace-calls">
        {calls?.map((call, index) => {
          const before = calls[index - 1];
          const moved = across && before?.trace !== call.trace;
          const waited = before ? Date.parse(call.at) - Date.parse(before.at) - before.ms : 0;
          const nextDay = before && dateOf(new Date(before.at)) !== dateOf(new Date(call.at));
          return (
            <Fragment key={call.seq}>
              {moved && <SessionName id={call.trace} at={call.at} />}
              {!moved && before && (nextDay || (continuous && waited >= GAP)) && (
                <li className="trace-gap">
                  {nextDay && <Time at={dateOf(new Date(call.at))} date />}
                  {continuous && duration(waited)}
                </li>
              )}
              <CallLine call={call} />
            </Fragment>
          );
        })}
      </ol>
      <More show={hasNextPage} next={fetchNextPage} />
    </>
  );
}

function SessionName({ id, at }: { id: string; at: string }) {
  const { data } = useRead("trace.list", { trace: id });
  const trace = data?.items[0];
  return (
    <li className="trace-session">
      {trace && (
        <Link href={tracePath(id)} className="trace-name">
          <Avatar member={trace.member} />
          <span className="truncate">{titleOf(trace)}</span>
          <Time at={at} />
        </Link>
      )}
    </li>
  );
}

const CallLine = ({ call }: { call: TraceCall }) => (
  <li className="trace-call">
    <time dateTime={call.at} title={new Date(call.at).toLocaleString(REGION)}>
      {new Date(call.at).toLocaleTimeString(REGION, { hour12: false })}
    </time>
    <ol>
      {call.steps.map((step, index) => (
        <StepLine key={index} step={step} />
      ))}
    </ol>
    <span className="trace-size">{size(call.chars)}</span>
    <span className="trace-time">{duration(call.ms)}</span>
  </li>
);

const short = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));
/** 入参写成一行。只有一项时不写名称。 */
function summary(input: unknown): ReactNode {
  if (typeof input !== "object" || input === null) return short(input);
  const entries = Object.entries(input);
  return entries.map(([name, value], index) => (
    <Fragment key={name}>
      {index > 0 && "  "}
      {entries.length > 1 && <span className="muted">{name} </span>}
      {short(value)}
    </Fragment>
  ));
}

function StepLine({ step }: { step: TraceStep }) {
  const [open, setOpen] = useState(false);
  const { operation, input, select, issue, error, skipped } = step;
  return (
    <li className={skipped ? "skipped" : undefined}>
      <button type="button" className="bare" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight className="chevron" />
        <b>{operation}</b>
        {skipped && <span className="muted">{tr("未执行", "Not run")}</span>}
        <span className="truncate">{summary(input)}</span>
      </button>
      {error && (
        <p className="failed">
          <CircleAlert /> <span>{error.message}</span>
        </p>
      )}
      {open && (
        <>
          <pre>{JSON.stringify(select ? { input, select } : input, null, 2)}</pre>
          {issue && (
            <button
              type="button"
              className="chip"
              onClick={() => navigate(issuePath({ identifier: issue }))}
            >
              {issue}
            </button>
          )}
        </>
      )}
    </li>
  );
}
