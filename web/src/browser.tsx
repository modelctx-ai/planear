import { Columns3, List, Save, Table2 } from "lucide-react";
import { type ReactNode, useMemo, useRef } from "react";
import { useSearchParams } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Filter, View, ViewDisplay } from "../../src/contract/index.ts";
import { read, useIssues, useRead, write } from "./api.ts";
import { DISPLAY, hidingFilter, IssueDisplayPanel } from "./display.tsx";
import { conditionsOf, FilterBar, FilterButton, filterOf, openFilterMenu } from "./filter.tsx";
import { Results } from "./results.tsx";
import {
  attempt,
  Dialog,
  Empty,
  Failed,
  IconButton,
  type MenuItem,
  openDialog,
  openMenu,
  PageHeader,
  textOf,
  useKeys,
} from "./ui.tsx";

type Layout = ViewDisplay["layout"];
const LAYOUTS: Record<Layout, [string, ReactNode]> = {
  list: ["列表", <List key="list" />],
  board: ["看板", <Columns3 key="board" />],
  table: ["表格", <Table2 key="table" />],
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
  const conditions = conditionsOf(filter);
  const edit = (next: Filter[]) => update({ filter: filterOf(next) });
  const full = scope ? filterOf([scope, filter]) : filter;
  const hiding = hidingFilter(display);
  const visible = hiding.length ? filterOf([full, ...hiding]) : full;
  const { items, total, error } = useIssues(visible, display.sort);
  const { data: everything } = useRead("issue.list", { filter: full, limit: 1 }, hiding.length > 0);
  const hidden = hiding.length > 0 && everything && total !== undefined && everything.total - total;

  const filterButton = useRef<HTMLSpanElement>(null);
  useKeys({ f: () => openFilterMenu(conditions, edit, filterButton.current) });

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
                label="保存视图"
                onClick={(e) =>
                  openSaveMenu({ filter, display }, e.currentTarget, view, scope && project)
                }
              >
                <Save />
              </IconButton>
            )}
            <span ref={filterButton}>
              <FilterButton conditions={conditions} edit={edit} />
            </span>
            <IssueDisplayPanel display={display} layouts={LAYOUTS} update={update} />
          </>
        }
      />
      <FilterBar conditions={conditions} edit={edit} />
      <Failed error={error} />
      {!error && total === 0 && !hidden && display.layout !== "board" && <Empty>没有任务</Empty>}
      {!error && (total !== undefined || items.length > 0) && (
        <Results items={items} filter={visible} display={display} project={project} />
      )}
      {hidden ? (
        <p className="hidden-count">
          {hidden} 条被显示选项隐藏
          <button
            type="button"
            className="quiet"
            onClick={() => update({ ended: "all", subIssues: true })}
          >
            显示
          </button>
        </p>
      ) : null}
    </>
  );
}

function openSaveMenu(
  { filter, display }: Query,
  anchor: Element,
  view: View | undefined,
  project: string | undefined,
) {
  const body = { filter, display };
  const items: MenuItem[] = [
    {
      key: "new",
      label: view ? "另存为新视图" : "保存为视图",
      run: () =>
        openDialog(
          <Dialog
            title="保存视图"
            submit="保存"
            onSubmit={async (form) => {
              const projects = view?.projects ?? (project ? [project] : []);
              const { view: saved } = await write("view.create", {
                ...body,
                projects,
                name: textOf(form, "name"),
                visibility: form.has("shared") ? "shared" : "private",
              });
              navigate(`/view/${saved.id}`);
            }}
          >
            <input name="name" required data-focus aria-label="名称" placeholder="名称" />
            <label className="check">
              <input type="checkbox" name="shared" /> 共享
            </label>
          </Dialog>,
        ),
    },
  ];
  if (!view?.owner) return openMenu({ anchor, placeholder: "保存视图", items });
  void attempt(async () => {
    const me = await read("member.me", {});
    if (view.owner?.id === me.id) {
      items.unshift({
        key: "update",
        label: `更新“${view.name}”`,
        run: () =>
          void attempt(async () => {
            await write("view.update", { view: view.id, version: view.version, ...body });
            navigate(`/view/${view.id}`, { replace: true });
          }),
      });
    }
    openMenu({ anchor, placeholder: "保存视图", items });
  });
}
