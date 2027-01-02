import { Search } from "lucide-react";
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearch } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Filter } from "../../../src/contract/index.ts";
import { excerptOf, HIT_GROUPS, iconOf, nameOf, pathOf } from "../common/hits.tsx";
import { Browser, type Query } from "../issue/browser.tsx";
import { DISPLAY } from "../issue/display.tsx";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { recents } from "../lib/recent.ts";
import { Time } from "../ui/bits.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { useKeys } from "../ui/keys.ts";
import { Empty, Failed, PageHeader, Tabs } from "../ui/page.tsx";

const RESULTS: Query = {
  filter: { all: [] },
  display: { ...DISPLAY, sort: [{ field: "updated", direction: "desc" }] },
};
type Group = keyof typeof HIT_GROUPS;
const LIMIT = 100;

/** 地址带搜索词，因此可以后退和分享。 */
export function SearchPage({ tab }: { tab?: string | undefined }) {
  const written = new URLSearchParams(useSearch()).get("q") ?? "";
  const [text, setText] = useState(written);
  useEffect(() => setText(written), [written]);
  const query = useDeferredValue(text.trim()).slice(0, 200);
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => field.current?.focus(), []);
  useKeys({ "/": () => field.current?.focus() });

  const { data: hits, error } = useRead("search", { query, limit: LIMIT }, query !== "");
  const inGroup = (group: Group) =>
    hits?.filter((hit) => (HIT_GROUPS[group].kinds as readonly string[]).includes(hit.kind));
  // 停下来之后才改地址，不为每个字留一条历史。
  useEffect(() => {
    const timer = setTimeout(() => {
      if (query === written) return;
      const next = query ? `?q=${encodeURIComponent(query)}` : "";
      navigate(location.pathname + next, { replace: true });
    }, 400);
    return () => clearTimeout(timer);
  }, [query, written]);

  const scope = useMemo<Filter>(() => ({ field: "text", op: "matches", value: query }), [query]);
  const header = {
    title: (
      <label className="search wide">
        <Search />
        <input
          ref={field}
          type="search"
          aria-label={tr("搜索", "Search")}
          placeholder={tr("搜索", "Search")}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "Enter") return;
            const first = results.current?.querySelector("a");
            if (event.key === "Enter" && !event.nativeEvent.isComposing) first?.click();
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (first) first.focus();
              else field.current?.blur();
            }
          }}
        />
      </label>
    ),
    tabs: (
      <Tabs
        label={tr("搜索", "Search")}
        query={query && `?q=${encodeURIComponent(query)}`}
        items={[
          { href: "/search", name: tr("全部", "All"), exact: true },
          ...(Object.keys(HIT_GROUPS) as Group[]).map((group) => ({
            href: `/search/${group}`,
            name: HIT_GROUPS[group].name,
            count: query ? inGroup(group)?.length : undefined,
          })),
        ]}
      />
    ),
  };
  if (tab === "issues" && query)
    return <Browser key={query} {...header} scope={scope} defaults={RESULTS} />;

  const shown = tab ? inGroup(tab as Group) : hits;
  const move = (from: Element, by: 1 | -1) => {
    const links = [...(results.current?.querySelectorAll("a") ?? [])];
    const next = links.indexOf(from as HTMLAnchorElement) + by;
    if (next < 0) field.current?.focus();
    else links[next]?.focus();
  };
  return (
    <>
      <PageHeader {...header} />
      <Failed error={error} />
      {query && hits?.length === 0 && (
        <Empty icon={<Search />}>{tr("没有结果", "No results")}</Empty>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: 方向键在结果的链接间移动 */}
      <div
        ref={results}
        onKeyDown={(event) => {
          const by = { ArrowDown: 1, ArrowUp: -1 }[event.key] as 1 | -1 | undefined;
          if (!by || !(event.target instanceof Element)) return;
          event.preventDefault();
          move(event.target, by);
        }}
      >
        {query
          ? shown?.map((hit) => (
              <Link key={`${hit.kind} ${hit.id}`} href={pathOf(hit)} className="hit">
                <span className="option-icon">{iconOf(hit)}</span>
                <span className="grow">
                  <span className="hit-name truncate">
                    <Marked text={nameOf(hit)} words={query} />
                  </span>
                  {excerptOf(hit) && (
                    <span className="muted truncate">
                      <Marked text={excerptOf(hit)} words={query} />
                    </span>
                  )}
                </span>
                <span className="updated">
                  <Time at={hit.at} />
                </span>
              </Link>
            ))
          : recents()
              .slice(0, 10)
              .map(({ id, name, href, phase }) => (
                <Link key={id} href={href} className="hit">
                  <span className="option-icon">
                    {phase ? <PhaseIcon phase={phase} /> : <Search className="muted" />}
                  </span>
                  <span className="grow truncate">{name}</span>
                </Link>
              ))}
      </div>
    </>
  );
}

/** 命中的词加粗。 */
function Marked({ text, words }: { text: string; words: string }) {
  const escaped = words
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!escaped.length) return text;
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "gi"));
  let at = 0;
  return parts.map((part, index) => {
    at += part.length;
    return index % 2 ? <mark key={at}>{part}</mark> : <Fragment key={at}>{part}</Fragment>;
  });
}
