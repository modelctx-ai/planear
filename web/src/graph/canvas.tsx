import cytoscape, {
  type CollectionReturnValue,
  type Core,
  type ElementDefinition,
  type NodeCollection,
  type StylesheetJson,
} from "cytoscape";
import fcose from "cytoscape-fcose";
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import type { ColorName, GraphLink, GraphNode, GraphType } from "../../../src/contract/index.ts";
import { plural, tr } from "../lib/i18n.ts";
import { colorsOf, useDark } from "../lib/theme.ts";
import { IconButton } from "../ui/controls.tsx";
import { linkId } from "./links.ts";

cytoscape.use(fcose);

/** 选中的节点（ID）或关系（linkId）。 */
export type Selected = { node: string } | { link: string } | null;
export interface Position {
  x: number;
  y: number;
}
export interface CanvasHandle {
  /** 不在画面内时移过去。 */
  reveal: (node: string) => void;
}

const SIZE = 62;
/** 露出来时离边多远。 */
const EDGE = 16;
/** 圆内放三行，每行约十格，中日韩文字占两格。 */
const LINES = 3;
const ROOM = 10;
const widthOf = (text: string) =>
  [...text].reduce((sum, char) => sum + (/[\u2e80-\uffef]/.test(char) ? 2 : 1), 0);
/** 西文按词换行，一行放不下的词才拆开；放不下的以省略号结尾。 */
function caption(name: string): string {
  const lines = [""];
  for (const word of name.split(/(\s+|[\u2e80-\uffef])/)) {
    const fits = (text: string) => widthOf((lines.at(-1) ?? "") + text.trimEnd()) <= ROOM;
    const put = (text: string) => {
      if (fits(text)) lines[lines.length - 1] += text;
      else lines.push(text.trimStart());
    };
    if (widthOf(word) <= ROOM) put(word);
    else {
      if (lines.at(-1)) lines.push("");
      for (const char of word) put(char);
    }
  }
  const shown = lines.slice(0, LINES).map((line) => line.trim());
  if (lines.length > LINES) shown[LINES - 1] = `${shown[LINES - 1]?.slice(0, -1)}…`;
  return shown.join("\n");
}

const TINTS: ColorName[] = [
  ...(["gray", "indigo", "blue", "teal", "green"] as const),
  ...(["yellow", "orange", "red", "pink", "purple"] as const),
];
function styles(): StylesheetJson {
  const tints = TINTS.map((name) => `tint-${name}` as const);
  const color = colorsOf([...tints, "page", "text", "muted", "weak", "accent"] as const);
  return [
    {
      selector: "node",
      style: {
        width: SIZE,
        height: SIZE,
        label: "data(caption)",
        color: color.page,
        "font-family": "Inter Variable, Inter, system-ui, sans-serif",
        "font-size": 10.5,
        "font-weight": 500,
        "text-wrap": "wrap",
        "text-max-width": `${SIZE}px`,
        "text-valign": "center",
        "text-halign": "center",
        "min-zoomed-font-size": 5,
      },
    },
    ...TINTS.map((name) => ({
      selector: `node[color = "${name}"]`,
      style: { "background-color": color[`tint-${name}`] },
    })),
    {
      selector: "edge",
      style: {
        width: 1.4,
        label: "data(relation)",
        color: color.muted,
        "line-color": color.weak,
        "target-arrow-color": color.weak,
        "target-arrow-shape": "triangle",
        "arrow-scale": 0.9,
        "curve-style": "bezier",
        "font-family": "Inter Variable, Inter, system-ui, sans-serif",
        "font-size": 9.5,
        "text-rotation": "autorotate",
        "text-background-color": color.page,
        "text-background-opacity": 1,
        "text-background-padding": "2px",
        "min-zoomed-font-size": 6,
      },
    },
    { selector: ".faded", style: { opacity: 0.22 } },
    {
      selector: "node.chosen",
      style: { "outline-width": 3, "outline-offset": 3, "outline-color": color.accent },
    },
    {
      selector: "edge.chosen",
      style: {
        width: 2.4,
        color: color.text,
        "line-color": color.accent,
        "target-arrow-color": color.accent,
      },
    },
    { selector: "core", style: { "active-bg-opacity": 0 } as never },
  ] as StylesheetJson;
}

/** 不全在画面内的，挪动画面让它刚好露出来。 */
function bringIn(cy: Core, element: Pick<CollectionReturnValue, "empty" | "renderedBoundingBox">) {
  if (element.empty()) return;
  const { x1, x2, y1, y2 } = element.renderedBoundingBox();
  const shift = (from: number, to: number, size: number) =>
    from < EDGE ? EDGE - from : Math.min(0, size - EDGE - to);
  const by = { x: shift(x1, x2, cy.width()), y: shift(y1, y2, cy.height()) };
  if (by.x || by.y) cy.animate({ panBy: by }, { duration: still.matches ? 0 : 200 });
}

const still = matchMedia("(prefers-reduced-motion: reduce)");

/** Neo4j 那样的节点与关系图：点选、双击展开、拖动、缩放。已在画面上的节点不因新加入的移动。 */
export default function Canvas({
  nodes,
  links,
  types,
  selected,
  select,
  expand,
  menu,
  positions,
  ref,
}: {
  nodes: GraphNode[];
  links: GraphLink[];
  types: GraphType[];
  selected: Selected;
  select: (selected: Selected) => void;
  expand: (node: string) => void;
  menu: (node: string, at: { clientX: number; clientY: number }) => void;
  /** 离开后再回来仍是原来的样子。 */
  positions: Map<string, Position>;
  ref: Ref<CanvasHandle>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const core = useRef<Core>(null);
  const actions = useRef({ select, expand, menu });
  actions.current = { select, expand, menu };
  const dark = useDark();

  useEffect(() => {
    if (!box.current) return;
    const cy = cytoscape({
      container: box.current,
      minZoom: 0.1,
      maxZoom: 3,
      boxSelectionEnabled: false,
      autounselectify: true,
    });
    core.current = cy;
    cy.on("tap", "node", ({ target }) => actions.current.select({ node: target.id() }));
    cy.on("tap", "edge", ({ target }) => actions.current.select({ link: target.id() }));
    cy.on("tap", ({ target }) => target === cy && actions.current.select(null));
    cy.on("dbltap", "node", ({ target }) => actions.current.expand(target.id()));
    cy.on("cxttap taphold", "node", ({ target, originalEvent }) => {
      const point =
        "changedTouches" in originalEvent
          ? (originalEvent as unknown as TouchEvent).changedTouches[0]
          : (originalEvent as MouseEvent);
      if (point) actions.current.menu(target.id(), point);
    });
    cy.on("mouseover mouseout", "node, edge", ({ type }) => {
      if (box.current) box.current.style.cursor = type === "mouseover" ? "pointer" : "";
    });
    // 打开详情后画面变窄，选中的可能被挡住。
    cy.on("resize", () => bringIn(cy, cy.nodes(".chosen")));
    return () => {
      cy.nodes().forEach((node) => void positions.set(node.id(), { ...node.position() }));
      cy.destroy();
      core.current = null;
    };
  }, [positions]);

  // 主题变了，颜色要重新取。
  useEffect(() => {
    core.current?.style(styles());
  }, [dark, positions]);

  useEffect(() => {
    const cy = core.current;
    if (!cy) return;
    const colors = new Map(types.map(({ name, color }) => [name, color]));
    const ids = new Map(nodes.map(({ id, key }) => [key, id]));
    const wanted: ElementDefinition[] = [
      ...nodes.map(({ id, name, type }) => ({
        group: "nodes" as const,
        data: { id, caption: caption(name), color: colors.get(type) ?? "gray" },
      })),
      ...links.flatMap((link) => {
        const [source, target] = [ids.get(link.from), ids.get(link.to)];
        if (!source || !target) return [];
        const data = { id: linkId(link), source, target, relation: link.relation };
        return [{ group: "edges" as const, data }];
      }),
    ];
    const keep = new Set(wanted.map(({ data }) => data.id));
    const placed = cy.nodes().length > 0;
    cy.elements()
      .filter((element) => !keep.has(element.id()))
      .forEach((element) => {
        if (element.isNode()) positions.set(element.id(), { ...element.position() });
        element.remove();
      });
    const fresh = wanted.filter(({ data }) => {
      const element = cy.$id(String(data.id));
      if (element.empty()) return true;
      element.data(data);
      return false;
    });
    cy.add(fresh);
    const added = cy.nodes().filter((node) => fresh.some(({ data }) => data.id === node.id()));
    const known = added.filter((node) => positions.has(node.id()));
    known.forEach((node) => void node.position(positions.get(node.id()) as Position));
    const loose = added.difference(known);
    if (loose.empty()) {
      if (!placed && added.nonempty()) cy.fit(undefined, 40);
      return;
    }
    const fixed = cy.nodes().difference(loose) as NodeCollection;
    // 新加入的从它连着的节点旁边长出来，没有相连的排在已有的下方，不压在别的上面。
    const box = fixed.boundingBox();
    loose.forEach((node, index) => {
      const near = node.neighborhood("node").intersection(fixed) as NodeCollection;
      const at = near.nonempty() ? near.first().position() : undefined;
      if (at)
        node.position({
          x: at.x + 90 * Math.cos(index * 2.4),
          y: at.y + 90 * Math.sin(index * 2.4),
        });
      else if (fixed.nonempty())
        node.position({
          x: box.x1 + SIZE / 2 + (index % 6) * 2 * SIZE,
          y: box.y2 + SIZE * (1 + 2 * Math.floor(index / 6)),
        });
    });
    cy.layout({
      name: "fcose",
      quality: nodes.length > 250 ? "default" : "proof",
      randomize: fixed.empty(),
      animate: !still.matches && nodes.length <= 250,
      animationDuration: 350,
      fit: fixed.empty(),
      padding: 40,
      nodeSeparation: 110,
      idealEdgeLength: () => 130,
      nodeRepulsion: () => 12000,
      gravity: 0.6,
      fixedNodeConstraint: fixed.map((node) => ({
        nodeId: node.id(),
        position: node.position(),
      })),
      stop: () => {
        // 只有几个节点时不放得太大。
        if (fixed.empty() && cy.zoom() > 1.2) {
          cy.zoom(1.2);
          cy.center();
        }
      },
    } as cytoscape.LayoutOptions).run();
  }, [nodes, links, types, positions]);

  // 画面上的内容变了也要重新标出。
  useEffect(() => {
    const cy = core.current;
    if (!cy) return;
    cy.elements().removeClass("chosen faded");
    const id = selected && ("node" in selected ? selected.node : selected.link);
    const chosen = id ? cy.$id(id) : cy.collection();
    if (chosen.empty()) return;
    chosen.addClass("chosen");
    const near =
      "node" in (selected ?? {})
        ? chosen.closedNeighborhood()
        : chosen.union(chosen.connectedNodes());
    cy.elements().difference(near).addClass("faded");
  }, [selected, nodes, links]);

  useImperativeHandle(ref, () => ({
    reveal: (id) => {
      const cy = core.current;
      if (cy) bringIn(cy, cy.$id(id));
    },
  }));
  const zoom = (by: number) => {
    const cy = core.current;
    cy?.zoom({
      level: cy.zoom() * by,
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  };

  return (
    <>
      <div
        ref={box}
        className="graph-canvas"
        role="img"
        aria-label={tr(
          `${nodes.length} 个节点，${links.length} 条关系`,
          `${plural(nodes.length, "node")}, ${plural(links.length, "link")}`,
        )}
      />
      <div className="graph-zoom">
        <IconButton label={tr("放大", "Zoom in")} onClick={() => zoom(1.3)}>
          <ZoomIn />
        </IconButton>
        <IconButton label={tr("缩小", "Zoom out")} onClick={() => zoom(1 / 1.3)}>
          <ZoomOut />
        </IconButton>
        <IconButton
          label={tr("看到全部", "Fit to screen")}
          onClick={() =>
            core.current?.animate({ fit: { eles: core.current.elements(), padding: 40 } })
          }
        >
          <Maximize />
        </IconButton>
      </div>
    </>
  );
}
