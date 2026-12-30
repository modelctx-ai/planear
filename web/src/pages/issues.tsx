import { Star, Trash2 } from "lucide-react";
import { useMemo } from "react";
import { navigate } from "wouter/use-browser-location";
import type { Filter } from "../../../src/contract/index.ts";
import { useRead, write } from "../api.ts";
import { Browser, type Query } from "../browser.tsx";
import { UNFINISHED } from "../names.ts";
import { attempt, Failed, IconButton, openMenu } from "../ui.tsx";

const ALL: Query = {
  filter: { all: [UNFINISHED] },
  display: { layout: "list", groupBy: { field: "phase" }, sort: [] },
};
export const AllIssues = () => <Browser title={<h1>所有任务</h1>} defaults={ALL} />;

export function ViewPage({ id }: { id: string }) {
  const { data: view, error } = useRead("view.get", { view: id });
  const { data: me } = useRead("member.me", {});
  const key = JSON.stringify(view && [view.filter, view.display, view.projects]);
  // 内容相同时保持引用，避免重新查询
  const { defaults, scope } = useMemo(() => {
    const { layout = "list", groupBy: group = null, sort = [] } = view?.display ?? {};
    // GraphQL 把省略的字段返回为 null，作为条件传回时须再省略。
    const groupBy = group && {
      field: group.field,
      ...(group.labelGroup && { labelGroup: group.labelGroup }),
    };
    const query: Query = {
      filter: view?.filter ?? { all: [] },
      display: { layout, groupBy, sort },
    };
    const range: Filter | undefined = view?.projects.length
      ? { field: "project", op: "in", values: view.projects }
      : undefined;
    return { defaults: query, scope: range };
  }, [key]);
  if (!view) return <Failed error={error} />;
  const broken = view.problems.filter((p) => p.kind === "invalid");
  return (
    <>
      {broken.map((p) => (
        <p key={p.message} className="empty error">
          {p.message}
        </p>
      ))}
      <Browser
        title={<h1>{view.name}</h1>}
        defaults={defaults}
        scope={scope}
        view={view}
        actions={
          <>
            <IconButton
              label={view.favorite ? "取消收藏" : "收藏"}
              pressed={view.favorite}
              onClick={() =>
                void attempt(() => write("view.favorite", { view: id, favorite: !view.favorite }))
              }
            >
              <Star />
            </IconButton>
            {view.owner && view.owner.id === me?.id && (
              <IconButton
                label="删除视图"
                onClick={(event) =>
                  openMenu({
                    anchor: event.currentTarget,
                    placeholder: "删除视图",
                    items: [
                      {
                        key: "delete",
                        label: `删除“${view.name}”`,
                        run: () =>
                          void attempt(async () => {
                            navigate("/issues");
                            await write("view.delete", { view: id });
                          }),
                      },
                    ],
                  })
                }
              >
                <Trash2 />
              </IconButton>
            )}
          </>
        }
      />
    </>
  );
}
