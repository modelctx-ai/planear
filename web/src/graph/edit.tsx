import { ArrowLeft, ArrowRight, Plus, X } from "lucide-react";
import { useState } from "react";
import type {
  GraphDetail,
  GraphLink,
  GraphNode,
  GraphNodeDetail,
  GraphNodeRef,
  GraphRelation,
  OperationInput,
  ResultFields,
} from "../../../src/contract/index.ts";
import { MarkdownField } from "../common/field.tsx";
import { ApiError, read, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import {
  type Anchor,
  attempt,
  confirmMenu,
  type Menu,
  type MenuItem,
  openDialog,
  openMenu,
  showMenu,
  toast,
} from "../ui/overlay.tsx";
import { TypeDot } from "./define.tsx";

/** 节点和关系的新建、修改、合并与删除。 */

interface Line {
  id: number;
  name: string;
  value: string;
  /** 类型里定义的属性，名称不能改。 */
  defined: boolean;
  hint: string;
}
let lastLine = 0;

/** 定义过的属性在前，其余已有的在后。已填的换类型后也留着。 */
function linesFor(graph: GraphDetail, type: string, filled: { name: string; value: string }[]) {
  const defined = graph.types.find(({ name }) => name === type)?.fields ?? [];
  const given = (name: string) => filled.find((line) => line.name === name)?.value ?? "";
  return [
    ...defined.map(({ name, description }) => ({
      name,
      value: given(name),
      defined: true,
      hint: description,
    })),
    ...filled
      .filter(({ name, value }) => value && !defined.some((field) => field.name === name))
      .map((line) => ({ ...line, defined: false, hint: "" })),
  ].map((line): Line => ({ ...line, id: ++lastLine }));
}
const filledIn = (fields: ResultFields) =>
  Object.entries(fields).map(([name, value]) => ({ name, value: String(value) }));

/** 新填的数字和真假按其本义存，原来是文字的仍存为文字。 */
function parsed(text: string, before: ResultFields[string] | undefined) {
  if (typeof before === "string") return text;
  if (text === "true" || text === "false") return text === "true";
  return text !== "" && String(Number(text)) === text ? Number(text) : text;
}
/** 与原来相比的改动，清空的为 null。 */
function fieldChanges(before: ResultFields, lines: Line[]) {
  const after = new Map(
    lines.flatMap(({ name, value }) =>
      name.trim() && value.trim() ? [[name.trim(), value.trim()] as const] : [],
    ),
  );
  const changes: NonNullable<OperationInput<"graph.apply">["nodes"]>[number]["fields"] = {};
  for (const name of Object.keys(before)) if (!after.has(name)) changes[name] = null;
  for (const [name, text] of after)
    if (String(before[name]) !== text) changes[name] = parsed(text, before[name]);
  return changes;
}

function FieldLines({ lines, onChange }: { lines: Line[]; onChange: (lines: Line[]) => void }) {
  const change = (id: number, patch: Partial<Line>) =>
    onChange(lines.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  return (
    <div className="field-lines">
      {lines.map((line) => (
        <div key={line.id}>
          {line.defined ? (
            <span className="truncate" title={line.name}>
              {line.name}
            </span>
          ) : (
            <input
              aria-label={tr("属性名", "Field name")}
              placeholder={tr("属性名", "Field name")}
              maxLength={100}
              value={line.name}
              onChange={(event) => change(line.id, { name: event.target.value })}
            />
          )}
          <input
            aria-label={line.name || tr("值", "Value")}
            placeholder={line.hint}
            value={line.value}
            onChange={(event) => change(line.id, { value: event.target.value })}
          />
          {!line.defined && (
            <IconButton
              label={tr("移除属性", "Remove field")}
              onClick={() => onChange(lines.filter(({ id }) => id !== line.id))}
            >
              <X />
            </IconButton>
          )}
        </div>
      ))}
      <button
        type="button"
        className="quiet"
        onClick={() =>
          onChange([...lines, { id: ++lastLine, name: "", value: "", defined: false, hint: "" }])
        }
      >
        <Plus /> {tr("添加属性", "Add field")}
      </button>
    </div>
  );
}

export const editNode = (
  graph: GraphDetail,
  node?: GraphNodeDetail,
  done?: (node: GraphNodeDetail) => unknown,
) => openDialog(<NodeDialog {...{ graph, node, done }} />);

/** 没有这个 key 的节点时为空。 */
const existing = (graph: GraphDetail, node: string) =>
  read("graph.node", { graph: graph.id, node }).catch((error) => {
    if (error instanceof ApiError && error.failure.code === "not_found") return null;
    throw error;
  });

function NodeDialog({
  graph,
  node,
  done,
}: {
  graph: GraphDetail;
  node: GraphNodeDetail | undefined;
  done: ((node: GraphNodeDetail) => unknown) | undefined;
}) {
  const [type, setType] = useState(node?.type ?? graph.types[0]?.name ?? "");
  const [lines, setLines] = useState(() => linesFor(graph, type, filledIn(node?.fields ?? {})));
  return (
    <Dialog
      title={node ? tr("编辑节点", "Edit node") : tr("新建节点", "New node")}
      submit={node ? tr("保存", "Save") : tr("新建", "Create")}
      onSubmit={async (form) => {
        const name = textOf(form, "name");
        const key = node?.key ?? (textOf(form, "key") || name);
        // 写入是合并，新建时不能悄悄改到已有的节点。
        const same = node ? null : await existing(graph, key);
        if (same && !same.deletedAt)
          throw new Error(
            tr(
              `已有 key 为“${key}”的节点：${same.name}`,
              `“${key}” is already used by ${same.name}`,
            ),
          );
        await write("graph.apply", {
          graph: graph.id,
          nodes: [
            {
              key,
              type,
              name,
              body: textOf(form, "body"),
              fields: fieldChanges(node?.fields ?? {}, lines),
              ...(node && { version: node.version }),
            },
          ],
        });
        await done?.(await read("graph.node", { graph: graph.id, node: key }));
      }}
    >
      <input
        name="name"
        className="title"
        required
        maxLength={200}
        data-focus
        aria-label={tr("名称", "Name")}
        placeholder={tr("名称", "Name")}
        defaultValue={node?.name}
      />
      <MarkdownField
        name="body"
        rows={3}
        aria-label={tr("说明", "Description")}
        placeholder={tr("说明", "Description")}
        defaultValue={node?.body}
      />
      <div className="properties-row">
        <select
          aria-label={tr("类型", "Type")}
          value={type}
          onChange={(event) => {
            setType(event.target.value);
            setLines(linesFor(graph, event.target.value, lines));
          }}
        >
          {graph.types.map(({ id, name }) => (
            <option key={id}>{name}</option>
          ))}
        </select>
        {!node && (
          <input
            name="key"
            className="key"
            maxLength={200}
            aria-label="key"
            placeholder={tr("业务编号，可不填", "Business ID, optional")}
          />
        )}
      </div>
      <FieldLines lines={lines} onChange={setLines} />
    </Dialog>
  );
}

const nodeItem = (graph: GraphDetail, node: GraphNodeRef, run: () => void): MenuItem => ({
  key: node.id,
  label: node.name,
  icon: <TypeDot type={graph.types.find(({ name }) => name === node.type)} />,
  ...(node.key !== node.name && { detail: node.key }),
  words: node.key,
  run,
});

/** 选一个节点，可按名称、编号、属性或说明查找。 */
export async function nodeMenu(
  graph: GraphDetail,
  placeholder: string,
  run: (node: GraphNode) => unknown,
  { types = [], except = [] }: { types?: string[]; except?: string[] } = {},
): Promise<Menu> {
  const find = async (search?: string) => {
    const [type] = types;
    const { items } = await read("graph.nodes", {
      graph: graph.id,
      limit: 50,
      ...(search && { search: search.slice(0, 200) }),
      ...(types.length === 1 && type && { type }),
    });
    return items
      .filter(({ id, type }) => !except.includes(id) && (!types.length || types.includes(type)))
      .map((node) => nodeItem(graph, node, () => void attempt(async () => run(node))));
  };
  const first = await find();
  return {
    placeholder,
    items: first,
    search: async (text) =>
      (await find(text)).filter((item) => !first.some(({ key }) => key === item.key)),
  };
}

const allows = (types: string[], type: string) => !types.length || types.includes(type);

/** 先选关系和方向，再选另一端。 */
export function linkMenu(
  graph: GraphDetail,
  node: GraphNodeRef,
  done: (other: GraphNode) => unknown,
): Menu {
  const item = (relation: GraphRelation, out: boolean): MenuItem => ({
    key: `${relation.id} ${out}`,
    label: relation.name,
    icon: out ? <ArrowRight /> : <ArrowLeft />,
    menu: () =>
      nodeMenu(
        graph,
        relation.name,
        async (other) => {
          const [from, to] = out ? [node, other] : [other, node];
          await write("graph.apply", {
            graph: graph.id,
            links: [{ from: from.key, relation: relation.name, to: to.key }],
          });
          await done(other);
        },
        { types: out ? relation.to : relation.from, except: [node.id] },
      ),
  });
  return {
    placeholder: tr("添加关系", "Add link"),
    items: graph.relations.flatMap((relation) => [
      ...(allows(relation.from, node.type) ? [item(relation, true)] : []),
      ...(allows(relation.to, node.type) ? [item(relation, false)] : []),
    ]),
  };
}

export const editLink = (graph: GraphDetail, link: GraphLink) =>
  openDialog(<LinkDialog graph={graph} link={link} />);

function LinkDialog({ graph, link }: { graph: GraphDetail; link: GraphLink }) {
  const [lines, setLines] = useState(() => linesFor(graph, "", filledIn(link.fields)));
  const { from, relation, to } = link;
  return (
    <Dialog
      title={relation}
      submit={tr("保存", "Save")}
      onSubmit={() =>
        write("graph.apply", {
          graph: graph.id,
          links: [{ from, relation, to, fields: fieldChanges(link.fields, lines) }],
        })
      }
    >
      <FieldLines lines={lines} onChange={setLines} />
    </Dialog>
  );
}

export const deleteLink = (
  graph: GraphDetail,
  { from, relation, to }: Pick<GraphLink, "from" | "relation" | "to">,
) =>
  attempt(() => write("graph_link.delete", { graph: graph.id, links: [{ from, relation, to }] }));

/** 可恢复，因此不再确认，提示里给撤销。 */
export const deleteNode = (graph: GraphDetail, node: GraphNodeRef) =>
  attempt(async () => {
    const nodes = [node.id];
    await write("graph_node.delete", { graph: graph.id, nodes });
    toast(tr(`已删除“${node.name}”`, `Deleted “${node.name}”`), false, {
      label: tr("撤销", "Undo"),
      run: () => void attempt(() => write("graph_node.restore", { graph: graph.id, nodes })),
    });
  });

/** 合并后不能撤销，再确认一次。 */
export const mergeInto = (
  graph: GraphDetail,
  gone: GraphNodeRef[],
  into: GraphNodeRef,
  anchor: Anchor,
  done?: () => unknown,
) =>
  confirmMenu(
    tr("合并后不能撤销", "This cannot be undone"),
    gone.length > 1
      ? tr(
          `把 ${gone.length} 个节点并入“${into.name}”`,
          `Merge ${plural(gone.length, "node")} into “${into.name}”`,
        )
      : tr(`并入“${into.name}”`, `Merge into “${into.name}”`),
    async () => {
      await write("graph_node.merge", {
        graph: graph.id,
        from: gone.map(({ id }) => id),
        into: into.id,
      });
      await done?.();
    },
    anchor,
  );

/** 在一组重复的节点里选保留哪一个。 */
export const openKeepMenu = (graph: GraphDetail, nodes: GraphNodeRef[], anchor: Anchor) =>
  openMenu({
    anchor,
    placeholder: tr("保留哪一个", "Which one to keep"),
    items: nodes.map((into) =>
      nodeItem(graph, into, () =>
        mergeInto(
          graph,
          nodes.filter(({ id }) => id !== into.id),
          into,
          anchor,
        ),
      ),
    ),
  });

export const openMergeMenu = (
  graph: GraphDetail,
  node: GraphNodeRef,
  anchor: Anchor,
  done: (into: GraphNode) => unknown,
) =>
  showMenu(
    nodeMenu(
      graph,
      tr("并入哪个节点", "Merge into"),
      (into) => mergeInto(graph, [node], into, anchor, () => done(into)),
      { except: [node.id] },
    ),
    anchor,
  );
