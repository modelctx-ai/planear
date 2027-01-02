import {
  Archive,
  CircleDashed,
  Columns3,
  Download,
  Ellipsis,
  Link2,
  List,
  PanelRight,
  Table2,
} from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Filter, Issue, View, ViewDisplay } from "../../../src/contract/index.ts";
import { SaveViewButtons, SaveViewForm } from "../common/views.tsx";
import { useIssues, useRead, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { useStored } from "../lib/stored.ts";
import { IconButton } from "../ui/controls.tsx";
import { keyText, useKeys } from "../ui/keys.ts";
import { attempt, copy, type MenuItem, showMenu } from "../ui/overlay.tsx";
import { Empty, Loading, PageHeader } from "../ui/page.tsx";
import { createIssue, useCreateDefaults } from "./create.tsx";
import { DISPLAY, hidingFilter, IssueDisplayPanel } from "./display.tsx";
import { exportIssues } from "./export.ts";
import { Facets } from "./facets.tsx";
import { FilterBar, FilterButton, openFilterMenu } from "./filter/bar.tsx";
import { wordsOf } from "./filter/menus.tsx";
import { filterOf, groupOf } from "./filter/model.ts";
import { Results } from "./results.tsx";
import { groupingOf, useGroups } from "./sections.ts";
import { scopeItem } from "./start.tsx";

type Layout = ViewDisplay["layout"];
const LAYOUTS: Record<Layout, [string, ReactNode]> = {
  list: [tr("列表", "List"), <List key="list" />],
  board: [tr("看板", "Board"), <Columns3 key="board" />],
  table: [tr("表格", "Table"), <Table2 key="table" />],
};

export interface Query {
  filter: Filter;
  display: ViewDisplay;
}
type Patch = { filter?: Filter } & Partial<ViewDisplay>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const KEPT = ["groupBy", "subGroupBy", "sort", "ended"] as const;

/**
 * 筛选放在地址中，前进后退和分享都保留。页面自己的显示选项记在本浏览器，
 * 下次打开沿用；视图的显示选项属于视图，保存前也放在地址中。
 */
function useQueryState(defaults: Query, own: boolean) {
  const [path] = useLocation();
  const [params, setParams] = useSearchParams();
  const [stored, setStored] = useStored<ViewDisplay>(own ? `display ${path}` : null);
  const raw = params.get("q");
  const query = useMemo<Query>(() => {
    const display = stored ? { ...defaults.display, ...stored } : defaults.display;
    try {
      if (raw) {
        const link = JSON.parse(raw);
        // 链接可以只写出与页面不同的显示选项。
        return { filter: link.filter, display: { ...display, ...link.display } };
      }
    } catch {
      // 地址被改坏时用默认条件。
    }
    return { filter: defaults.filter, display };
  }, [raw, stored, defaults]);
  const put = (next: Query) => {
    if (own) setStored(same(next.display, defaults.display) ? null : next.display);
    const usual = same(next.filter, defaults.filter) && (own || same(next, defaults));
    setParams(usual ? {} : { q: JSON.stringify(next) }, { replace: true });
  };
  const update = ({ filter = query.filter, ...display }: Patch) =>
    put({ filter, display: { ...query.display, ...display } });
  const differs = (key: keyof ViewDisplay) => !same(query.display[key], defaults.display[key]);
  return {
    ...query,
    update,
    /** 只换布局或显示的属性，不必提示存为视图。 */
    changed: !same(query.filter, defaults.filter) || KEPT.some((key) => differs(key)),
    edited: !same(query, defaults),
    revert: () => put(defaults),
    ...(!same(query.display, defaults.display) && {
      reset: () => put({ filter: query.filter, display: defaults.display }),
    }),
  };
}

export function Browser({
  title,
  tabs,
  scope,
  defaults,
  view,
  project,
  actions,
  panel,
  before,
  empty,
  more = () => [],
  order,
}: {
  title: ReactNode;
  tabs?: ReactNode;
  /** 页面自身的范围，不在条件栏中显示。 */
  scope?: Filter | undefined;
  defaults: Query;
  view?: View;
  project?: string;
  actions?: ReactNode;
  /** 放在统计栏上方的内容。有时统计栏默认打开。 */
  panel?: ReactNode;
  /** 列在任务前面的内容。有时没有任务也不显示空状态。 */
  before?: ReactNode;
  /** 范围内本来就没有任务时显示的内容。不给时可以新建。 */
  empty?: ReactNode;
  /** 没有选排序时按这些编号的次序。 */
  order?: string[];
  /** 「⋯」中排在最前的操作。 */
  more?: (anchor: Element) => MenuItem[] | Promise<MenuItem[]>;
}) {
  const query = useQueryState(defaults, !view);
  const { filter, display, update, reset, revert } = query;
  const changed = view ? query.edited : query.changed;
  const { data: me } = useRead("member.me", {});
  const own = Boolean(view?.owner && view.owner.id === me?.id);
  const edit = (next: Filter) => update({ filter: next });
  const full: Filter = scope ? { all: [scope, filter] } : filter;
  useCreateDefaults(full);
  const untouched = same(filter, defaults.filter);
  const hiding = hidingFilter(display);
  const visible: Filter = hiding.length ? { all: [full, ...hiding] } : full;
  /** 选值的菜单里，数量在这个范围内统计。 */
  const within: Filter = { all: [...(scope ? [scope] : []), ...hiding] };
  const { items: found, total, error } = useIssues(visible, display.sort);
  const { groupBy, subGroupBy } = groupingOf(display);
  useGroups(visible, groupBy);
  useGroups(visible, subGroupBy);
  const items = useMemo(() => {
    if (!order || display.sort.length) return found;
    const place = ({ identifier }: Issue) => order.indexOf(identifier);
    return found.toSorted((a, b) => place(a) - place(b));
  }, [found, order, display.sort]);
  const { data: everything } = useRead("issue.list", { filter: full, limit: 1 }, hiding.length > 0);
  const hidden = hiding.length > 0 && everything && total !== undefined && everything.total - total;
  // 看板留着空列时，列本身就是可放任务的地方。
  const blank =
    !error && total === 0 && !hidden && !(display.layout === "board" && display.emptyGroups);
  const [stored, setFacets] = useStored<boolean>(panel ? "facets panel" : "facets");
  const facets = stored ?? Boolean(panel);
  const toggleFacets = () => setFacets(!facets);

  const filterButton = useRef<HTMLSpanElement>(null);
  // 从视图页新建时，打开列表就在存。
  const [naming, setNaming] = useState(() => new URLSearchParams(location.search).has("save"));
  const create = async (fields: Parameters<Parameters<typeof SaveViewForm>[0]["create"]>[0]) => {
    const projects = view?.projects ?? (scope && project ? [project] : []);
    const { view: saved } = await write("view.create", { ...fields, filter, display, projects });
    setNaming(false);
    navigate(project ? `/project/${project}/view/${saved.id}` : `/view/${saved.id}`);
  };
  const save = () =>
    void attempt(async () => {
      if (!view) return;
      await write("view.update", { view: view.id, version: view.version, filter, display });
      navigate(location.pathname, { replace: true });
    });
  useKeys({
    f: () => openFilterMenu(filter, edit, filterButton.current, within),
    "shift+f": () => {
      const { mode, items } = groupOf(filter);
      if (items.length) edit(filterOf({ mode, items: items.slice(0, -1) }));
    },
    "alt+shift+f": () => edit({ all: [] }),
    "alt+v": () => setNaming(true),
    "alt+s": () => changed && own && save(),
    "mod+b": () => update({ layout: display.layout === "board" ? "list" : "board" }),
    "mod+i": toggleFacets,
    "]": toggleFacets,
  });

  const openMore = (anchor: Element) => {
    const inProject = project && JSON.stringify({ filter: full, display: DISPLAY });
    const range = {
      filter: full,
      sort: display.sort,
      ...(!changed && view && { view }),
      ...(same(filter, { all: [] }) && !view && project && { project }),
    };
    const load = async () => ({
      placeholder: tr("更多操作", "More actions"),
      plain: true,
      items: [
        await scopeItem(range),
        ...(await more(anchor)),
        {
          key: "copy",
          label: tr("复制链接", "Copy link"),
          icon: <Link2 />,
          section: 1,
          run: () => void copy(location.href),
        },
        {
          key: "export",
          label: tr("导出 CSV", "Export CSV"),
          icon: <Download />,
          section: 1,
          run: () =>
            void exportIssues(visible, display.sort, view?.name ?? project ?? tr("任务", "Issues")),
        },
        {
          key: "archive",
          label: tr("已归档的任务", "Archived issues"),
          icon: <Archive />,
          section: 1,
          run: () =>
            navigate(inProject ? `/archive?q=${encodeURIComponent(inProject)}` : "/archive"),
        },
      ],
    });
    void showMenu(load(), anchor);
  };

  return (
    <>
      <PageHeader
        title={
          naming ? (
            <SaveViewForm
              name={() => wordsOf(filter)}
              create={create}
              close={() => setNaming(false)}
            />
          ) : (
            title
          )
        }
        actions={
          !naming && (
            <>
              {actions}
              <IconButton
                label={tr("更多操作", "More actions")}
                onClick={(event) => openMore(event.currentTarget)}
              >
                <Ellipsis />
              </IconButton>
            </>
          )
        }
        tabs={tabs}
        tools={
          <>
            {changed && !naming && (
              <SaveViewButtons
                own={own}
                view={Boolean(view)}
                reset={revert}
                save={() => setNaming(true)}
                update={save}
              />
            )}
            <span ref={filterButton}>
              <FilterButton filter={filter} edit={edit} within={within} />
            </span>
            <IssueDisplayPanel display={display} layouts={LAYOUTS} update={update} reset={reset} />
            <IconButton
              label={tr("统计 ]", "Breakdown ]")}
              className="facets-toggle"
              pressed={facets}
              onClick={toggleFacets}
            >
              <PanelRight />
            </IconButton>
          </>
        }
      />
      <FilterBar filter={filter} edit={edit} within={within} />
      <div className={facets ? "browse with-facets" : "browse"}>
        <div className="browse-main">
          {before}
          <Loading error={error} done={total !== undefined || items.length > 0} />
          {blank && !before && untouched && empty}
          {blank && !before && !(untouched && empty) && (
            <Empty
              icon={<CircleDashed />}
              action={
                untouched
                  ? {
                      name: tr("新建任务", "New issue"),
                      hint: "C",
                      run: () => createIssue({ project }),
                    }
                  : {
                      name: tr("清除筛选", "Clear filters"),
                      hint: keyText("alt+shift+f"),
                      run: () => edit(defaults.filter),
                    }
              }
            >
              {tr("没有任务", "No issues")}
            </Empty>
          )}
          {!blank && !error && (total !== undefined || items.length > 0) && (
            <Results
              items={items}
              filter={visible}
              display={display}
              update={update}
              project={project}
            />
          )}
          {hidden ? (
            <p className="hidden-count">
              {tr(
                `${hidden} 条被显示选项隐藏`,
                `${plural(hidden, "issue")} hidden by display options`,
              )}
              <button
                type="button"
                className="quiet"
                onClick={() => update({ ended: "all", subIssues: true })}
              >
                {tr("显示", "Show")}
              </button>
            </p>
          ) : null}
        </div>
        {facets && (
          <Facets scope={visible} filter={filter} edit={edit} project={project}>
            {panel}
          </Facets>
        )}
      </div>
    </>
  );
}
