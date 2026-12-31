import { Columns3, List, Save, Table2 } from "lucide-react";
import { type ReactNode, useMemo, useRef } from "react";
import { useSearchParams } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Filter, View, ViewDisplay } from "../../../src/contract/index.ts";
import { openSaveViewMenu } from "../common/views.tsx";
import { useIssues, useRead, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { useKeys } from "../ui/keys.ts";
import { Empty, Failed, PageHeader } from "../ui/page.tsx";
import { DISPLAY, hidingFilter, IssueDisplayPanel } from "./display.tsx";
import { FilterBar, FilterButton, openFilterMenu } from "./filter/bar.tsx";
import { Results } from "./results.tsx";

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

/** 临时修改放在地址中，前进后退和分享都保留。与默认相同时不写。 */
function useQueryState(
  defaults: Query,
): [Query, (patch: { filter?: Filter } & Partial<ViewDisplay>) => void, boolean] {
  const [params, setParams] = useSearchParams();
  const raw = params.get("q");
  const query = useMemo<Query>(() => {
    try {
      if (raw) {
        const { filter, display } = JSON.parse(raw);
        // 链接可以只写出与默认不同的显示选项。
        return { filter, display: { ...DISPLAY, ...display } };
      }
    } catch {
      // 地址被改坏时用默认条件。
    }
    return defaults;
  }, [raw, defaults]);
  const update = ({
    filter = query.filter,
    ...display
  }: { filter?: Filter } & Partial<ViewDisplay>) => {
    const next: Query = { filter, display: { ...query.display, ...display } };
    const same = JSON.stringify(next) === JSON.stringify(defaults);
    setParams(same ? {} : { q: JSON.stringify(next) }, { replace: true });
  };
  return [query, update, raw !== null];
}

export function Browser({
  title,
  tabs,
  scope,
  defaults,
  view,
  project,
  actions,
}: {
  title: ReactNode;
  tabs?: ReactNode;
  /** 页面自身的范围，不在条件栏中显示。 */
  scope?: Filter | undefined;
  defaults: Query;
  view?: View;
  project?: string;
  actions?: ReactNode;
}) {
  const [{ filter, display }, update, changed] = useQueryState(defaults);
  const edit = (next: Filter) => update({ filter: next });
  const full: Filter = scope ? { all: [scope, filter] } : filter;
  const hiding = hidingFilter(display);
  const visible: Filter = hiding.length ? { all: [full, ...hiding] } : full;
  const { items, total, error } = useIssues(visible, display.sort);
  const { data: everything } = useRead("issue.list", { filter: full, limit: 1 }, hiding.length > 0);
  const hidden = hiding.length > 0 && everything && total !== undefined && everything.total - total;

  const filterButton = useRef<HTMLSpanElement>(null);
  useKeys({ f: () => openFilterMenu(filter, edit, filterButton.current) });

  return (
    <>
      <PageHeader
        title={title}
        actions={actions}
        tabs={tabs}
        tools={
          <>
            {changed && (
              <IconButton
                label={tr("保存视图", "Save view")}
                onClick={(e) =>
                  openSaveMenu({ filter, display }, e.currentTarget, view, scope && project)
                }
              >
                <Save />
              </IconButton>
            )}
            <span ref={filterButton}>
              <FilterButton filter={filter} edit={edit} />
            </span>
            <IssueDisplayPanel display={display} layouts={LAYOUTS} update={update} />
          </>
        }
      />
      <FilterBar filter={filter} edit={edit} />
      <Failed error={error} />
      {!error && total === 0 && !hidden && display.layout !== "board" && (
        <Empty>{tr("没有任务", "No issues")}</Empty>
      )}
      {!error && (total !== undefined || items.length > 0) && (
        <Results items={items} filter={visible} display={display} project={project} />
      )}
      {hidden ? (
        <p className="hidden-count">
          {tr(`${hidden} 条被显示选项隐藏`, `${plural(hidden, "issue")} hidden by display options`)}
          <button
            type="button"
            className="quiet"
            onClick={() => update({ ended: "all", subIssues: true })}
          >
            {tr("显示", "Show")}
          </button>
        </p>
      ) : null}
    </>
  );
}

const openSaveMenu = (
  { filter, display }: Query,
  anchor: Element,
  view: View | undefined,
  project: string | undefined,
) =>
  openSaveViewMenu({
    anchor,
    view,
    create: async (fields) => {
      const projects = view?.projects ?? (project ? [project] : []);
      const { view: saved } = await write("view.create", { ...fields, filter, display, projects });
      navigate(`/view/${saved.id}`);
    },
    update: async () => {
      if (!view) return;
      await write("view.update", { view: view.id, version: view.version, filter, display });
      navigate(`/view/${view.id}`, { replace: true });
    },
  });
