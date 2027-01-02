import { keepPreviousData } from "@tanstack/react-query";
import {
  Braces,
  Copy,
  Expand,
  EyeOff,
  Link2,
  PanelLeft,
  Play,
  Plus,
  Search,
  Table2,
  Waypoints,
  X,
} from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type { GraphDetail, GraphNode } from "../../../src/contract/index.ts";
import { read, useQuery } from "../lib/api.ts";
import { duration, number, plural, tr } from "../lib/i18n.ts";
import { IconButton, Segments } from "../ui/controls.tsx";
import { useKeys } from "../ui/keys.ts";
import { later } from "../ui/later.tsx";
import { attempt, copy, openMenu, pointOf, showMenu, toast } from "../ui/overlay.tsx";
import { Empty, Failed, Loading } from "../ui/page.tsx";
import type { CanvasHandle, Position, Selected } from "./canvas.tsx";
import { editType, TypeDot } from "./define.tsx";
import { editNode, nodeMenu } from "./edit.tsx";
import { LinkPanel, NodePanel } from "./inspector.tsx";
import { linkId, queryFor, queryPath } from "./links.ts";
import { ResultTable } from "./results.tsx";

const loadCanvas = () => import("./canvas.tsx");
const Canvas = later(loadCanvas);

/** 打开时先看这么多，名称还看得清。 */
const FIRST = 80;
const AROUND = 300;
const MOST = 500;
const MORE = 100;

type Mode = "graph" | "table" | "raw";
/** 选定后，换一条语句仍用它。 */
let preferred: Mode = "graph";

/** 画面上的节点都移走了。 */
const NOTHING = { nodes: [], links: [] };

/** 离开又回来时，画面保持原样。只在本次打开期间记着。 */
interface Scene {
  ids: string[] | null;
  /** 节点展开、隐藏过，已不是语句的结果。 */
  changed: boolean;
  positions: Map<string, Position>;
}
const scenes = new Map<string, Scene>();
function sceneOf(key: string): Scene {
  const scene = scenes.get(key) ?? { ids: null, changed: false, positions: new Map() };
  scenes.set(key, scene);
  return scene;
}

/**
 * 浏览图谱。query 取自地址，给出时只看它的结果；focus 为一个节点，看它和直接相连的。
 * 画面上有哪些节点由 ids 决定，内容随数据更新。
 */
export function Explorer({
  graph,
  query = "",
  focus,
  toggleSchema,
}: {
  graph: GraphDetail;
  query?: string;
  focus?: string;
  toggleSchema?: () => void;
}) {
  const scene = useMemo(
    () => sceneOf([graph.id, focus, query].join(" ")),
    [graph.id, focus, query],
  );
  const [ids, setIds] = useState(scene.ids);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<Selected>(focus ? { node: focus } : null);
  const [mode, setMode] = useState(preferred);
  const canvas = useRef<CanvasHandle>(null);
  const editable = !graph.archivedAt;

  // 画图的代码与数据同时下载，不等数据到了才开始。
  useState(() => void loadCanvas().catch(() => {}));
  const asked = { graph: graph.id, query };
  const answer = useQuery({
    queryKey: ["graph.query", asked],
    queryFn: () => read("graph.query", asked),
    enabled: graph.nodes > 0 && query !== "",
    placeholderData: keepPreviousData,
  });
  // 没写语句时看关系最多的，或这个节点周围。
  const area = {
    graph: graph.id,
    ...(focus ? { nodes: [focus], around: true, limit: AROUND } : { limit: FIRST }),
  };
  const overview = useQuery({
    queryKey: ["graph.view", area],
    queryFn: () => read("graph.view", area),
    enabled: graph.nodes > 0 && query === "",
    placeholderData: keepPreviousData,
  });
  const { data: result, error: failure } = query ? answer : overview;
  // 已有画面时，刷新失败不把它换掉。
  const error = result ? null : failure;
  const first = result?.nodes.map(({ id }) => id);
  const shownIds = ids ?? first;
  // 结果里的节点一直跟着语句走，展开或隐藏过才按当时的那些取。
  const own = { graph: graph.id, nodes: ids ?? [], limit: MOST };
  const { data: kept } = useQuery({
    queryKey: ["graph.view", own],
    queryFn: () => read("graph.view", own),
    enabled: ids !== null && ids.length > 0,
    placeholderData: keepPreviousData,
  });
  const scope = ids === null ? result : ids.length ? kept : NOTHING;
  const visible = useMemo(() => {
    const nodes = (scope?.nodes ?? []).filter(({ type }) => !hidden.has(type));
    const keys = new Set(nodes.map(({ key }) => key));
    const links = (scope?.links ?? []).filter(({ from, to }) => keys.has(from) && keys.has(to));
    return { nodes, links };
  }, [scope, hidden]);

  const change = (next: string[]) => {
    scene.ids = next;
    scene.changed = true;
    setIds(next);
  };
  const add = (nodes: GraphNode[]) => {
    const present = shownIds ?? [];
    const fresh = nodes.map(({ id }) => id).filter((id) => !present.includes(id));
    if (!fresh.length) return;
    if (present.length + fresh.length > MOST)
      toast(tr(`画面上至多 ${MOST} 个节点`, `At most ${MOST} nodes fit here`), true);
    change([...present, ...fresh].slice(0, MOST));
  };
  const focusOn = (node: GraphNode) => {
    add([node]);
    setHidden(new Set([...hidden].filter((type) => type !== node.type)));
    setSelected({ node: node.id });
    // 新加入的节点先摆好位置。
    setTimeout(() => canvas.current?.reveal(node.id), 450);
  };
  const focusOnId = (id: string) =>
    attempt(async () => focusOn(await read("graph.node", { node: id })));
  const expand = (id: string) =>
    attempt(async () => {
      const { nodes } = await read("graph.view", {
        graph: graph.id,
        nodes: [id],
        around: true,
        limit: MOST,
      });
      const present = new Set(shownIds);
      const fresh = nodes.filter((node) => !present.has(node.id));
      if (fresh.length > MORE)
        toast(tr(`先加入了 ${MORE} 个，再展开一次看更多`, `Added ${MORE}. Expand again for more`));
      add(fresh.slice(0, MORE));
    });
  const hide = (id: string) => {
    change((shownIds ?? []).filter((other) => other !== id));
    setSelected(null);
  };
  const find = (anchor?: Element) =>
    void showMenu(nodeMenu(graph, tr("查找节点", "Find a node"), focusOn), anchor);
  /** 画面动过就写成正好取出这些节点的语句。 */
  const copyView = () => {
    const plain = !scene.changed && !hidden.size;
    const path =
      plain && focus
        ? `/node/${focus}`
        : queryPath(graph.id, plain ? query : queryFor(visible.nodes));
    void copy(location.origin + path, tr("已复制当前画面的链接", "Copied a link to this view"));
  };
  const create = () => editNode(graph, undefined, focusOn);
  useKeys({
    f: () => find(),
    Escape: () => (selected ? setSelected(null) : false),
  });

  if (!graph.nodes)
    return graph.types.length || !editable ? (
      <Empty
        icon={<Waypoints />}
        {...(editable && { action: { name: tr("新建节点", "New node"), run: create } })}
      >
        {tr("还没有节点", "No nodes yet")}
      </Empty>
    ) : (
      <Empty
        icon={<Waypoints />}
        action={{ name: tr("新建节点类型", "New node type"), run: () => editType(graph) }}
      >
        {tr("先定义有哪些节点", "Define the node types first")}
      </Empty>
    );

  const openNodeMenu = (id: string, at: { clientX: number; clientY: number }) =>
    openMenu({
      anchor: pointOf(at),
      placeholder: visible.nodes.find((node) => node.id === id)?.name ?? "",
      plain: true,
      items: [
        {
          key: "expand",
          label: tr("展开相连的", "Expand"),
          icon: <Expand />,
          run: () => void expand(id),
        },
        { key: "hide", label: tr("从画面移走", "Hide"), icon: <EyeOff />, run: () => hide(id) },
      ],
    });
  const link =
    selected && "link" in selected
      ? scope?.links.find((one) => linkId(one) === selected.link)
      : undefined;
  const counts = new Map<string, number>();
  for (const { type } of scope?.nodes ?? []) counts.set(type, (counts.get(type) ?? 0) + 1);
  const rows = (query && answer.data?.rows) || [];
  const columns = answer.data?.columns ?? [];
  const drawn = (scope?.nodes.length ?? 0) > 0;
  // 只有数值时没有画面可看。
  const shown = mode === "graph" && !drawn && rows.length ? "table" : mode;
  const raw = () =>
    JSON.stringify({ ...(rows.length && { columns, rows }), ...visible }, undefined, 2);
  /** 语句的结果说明有几条和用时；展开或移走过的只说现在有多少。 */
  const totals = () => {
    const { nodes, links } = visible;
    const some = number(nodes.length);
    const counted = [
      query || focus || ids
        ? tr(`${some} 个节点`, plural(nodes.length, "node"))
        : tr(`${some} / ${number(graph.nodes)} 个节点`, `${some} of ${number(graph.nodes)} nodes`),
      tr(`${number(links.length)} 条关系`, plural(links.length, "link")),
    ];
    const asked = query && ids === null ? answer.data : undefined;
    return [
      ...(asked ? [tr(`${number(asked.records)} 条记录`, plural(asked.records, "record"))] : []),
      ...(drawn ? counted : []),
      ...(asked ? [duration(asked.ms)] : []),
      ...((query || focus) && ids === null && result?.truncated
        ? [tr("没有显示全部", "Not all shown")]
        : []),
    ];
  };
  return (
    <div className="explorer">
      {!focus && <QueryBar key={query} graph={graph} query={query} toggleSchema={toggleSchema} />}
      {error && <Failed error={error} />}
      {(query ? answer.data?.warnings : [])?.map((text) => (
        <p key={text} className="query-warning">
          {text}
        </p>
      ))}
      {!error && (
        <div className={selected ? "explorer-body inspecting" : "explorer-body"}>
          <div className="result-bar">
            <Segments
              options={{
                ...((drawn || !rows.length) && {
                  graph: [tr("图", "Graph"), <Waypoints key="icon" />] as const,
                }),
                table: [tr("表", "Table"), <Table2 key="icon" />],
                raw: [tr("原始", "Raw"), <Braces key="icon" />],
              }}
              value={shown}
              onChange={(next) => {
                preferred = next;
                setMode(next);
              }}
            />
            <span className="grow" />
            <IconButton
              label={tr("查找节点 F", "Find a node F")}
              onClick={(event) => find(event.currentTarget)}
            >
              <Search />
            </IconButton>
            {shown === "raw" ? (
              <IconButton
                label={tr("复制内容", "Copy the content")}
                onClick={() => void copy(raw(), tr("已复制", "Copied"))}
              >
                <Copy />
              </IconButton>
            ) : (
              <IconButton
                label={tr("复制当前画面的链接", "Copy link to this view")}
                onClick={copyView}
              >
                <Link2 />
              </IconButton>
            )}
            {editable && graph.types.length > 0 && (
              <IconButton label={tr("新建节点", "New node")} onClick={create}>
                <Plus />
              </IconButton>
            )}
          </div>
          {!scope ? (
            <Loading error={null} />
          ) : !drawn && !rows.length ? (
            <Empty icon={<Waypoints />}>{tr("没有结果", "No results")}</Empty>
          ) : shown === "raw" ? (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: 内容可滚动，须能用键盘滚
            <pre className="query-raw" tabIndex={0}>
              {raw()}
            </pre>
          ) : shown === "table" ? (
            <ResultTable {...{ graph, columns, rows, ...visible }} open={focusOnId} />
          ) : (
            <div className="graph-stage">
              <Suspense fallback={<Loading error={null} />}>
                <Canvas
                  ref={canvas}
                  {...visible}
                  types={graph.types}
                  positions={scene.positions}
                  selected={selected}
                  select={setSelected}
                  expand={(id) => void expand(id)}
                  menu={openNodeMenu}
                />
              </Suspense>
              <div className="legend">
                {graph.types
                  .filter(({ name }) => counts.has(name))
                  .map((type) => (
                    <button
                      key={type.id}
                      type="button"
                      className="chip"
                      aria-pressed={!hidden.has(type.name)}
                      onClick={() => {
                        const next = new Set(hidden);
                        if (!next.delete(type.name)) next.add(type.name);
                        setHidden(next);
                      }}
                    >
                      <TypeDot type={type} />
                      {type.name}
                      <span className="count">{counts.get(type.name)}</span>
                    </button>
                  ))}
              </div>
            </div>
          )}
          {scope && (
            <footer className="result-totals">
              {totals().map((text) => (
                <span key={text}>{text}</span>
              ))}
            </footer>
          )}
          {selected && "node" in selected && (
            <NodePanel
              key={selected.node}
              id={selected.node}
              graph={graph}
              expand={() => void expand(selected.node)}
              hide={() => hide(selected.node)}
              open={focusOnId}
              close={() => setSelected(null)}
            />
          )}
          {link && (
            <LinkPanel
              key={linkId(link)}
              link={link}
              graph={graph}
              ends={scope?.nodes ?? []}
              open={focusOnId}
              close={() => setSelected(null)}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** 语句写进地址，因此可以后退、收藏和分享。 */
function QueryBar({
  graph,
  query,
  toggleSchema,
}: {
  graph: GraphDetail;
  query: string;
  toggleSchema: (() => void) | undefined;
}) {
  const [text, setText] = useState(query);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setText(query), [query]);
  const run = () => navigate(queryPath(graph.id, text.trim()));
  return (
    <form
      className="query-bar"
      onSubmit={(event) => {
        event.preventDefault();
        run();
      }}
    >
      {toggleSchema && (
        <IconButton label={tr("图谱内容", "Graph contents")} onClick={toggleSchema}>
          <PanelLeft />
        </IconButton>
      )}
      <textarea
        ref={field}
        rows={1}
        spellCheck={false}
        aria-label={tr("Cypher 语句", "Cypher query")}
        placeholder={`MATCH (a)-[r]->(b) RETURN a, r, b`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") event.currentTarget.blur();
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          run();
        }}
      />
      {query && (
        <IconButton
          label={tr("清除语句", "Clear query")}
          onClick={() => navigate(queryPath(graph.id))}
        >
          <X />
        </IconButton>
      )}
      <button
        type="submit"
        className="icon"
        title={tr("执行 ↵", "Run ↵")}
        aria-label={tr("执行", "Run")}
      >
        <Play />
      </button>
    </form>
  );
}
