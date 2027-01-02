import { Plus, X } from "lucide-react";
import { useState } from "react";
import { navigate } from "wouter/use-browser-location";
import type {
  ColorName,
  Graph,
  GraphDetail,
  GraphField,
  GraphRelation,
  GraphType,
} from "../../../src/contract/index.ts";
import { write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Dot } from "../ui/bits.tsx";
import { Chips, IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { Colors } from "../ui/object-icon.tsx";
import { attempt, copy, openDialog, openMenu } from "../ui/overlay.tsx";

/** 图谱、节点类型和关系的新建与修改。规则见 docs/design/graph.md。 */

export const TypeDot = ({ type }: { type: GraphType | undefined }) => (
  <Dot color={`var(--tint-${type?.color ?? "gray"})`} />
);

export const createGraph = () =>
  openDialog(
    <Dialog
      title={tr("新建图谱", "New graph")}
      submit={tr("新建", "Create")}
      onSubmit={async (form) => {
        const { graph } = await write("graph.create", {
          name: textOf(form, "name"),
          description: textOf(form, "description"),
        });
        navigate(`/graph/${graph.id}/structure`);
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
      />
      <textarea
        name="description"
        rows={4}
        aria-label={tr("说明", "Description")}
        placeholder={tr(
          "放什么、数据从哪来、怎样维护。Agent 写入前会读",
          "What it holds, where the data comes from and how to maintain it. Agents read this first",
        )}
      />
    </Dialog>,
  );

export function openGraphMenu(graph: Graph, anchor: Element) {
  const { id, name, version, archivedAt } = graph;
  openMenu({
    anchor,
    placeholder: tr("更多操作", "More actions"),
    plain: true,
    items: [
      {
        key: "copy",
        label: tr("复制链接", "Copy link"),
        run: () => void copy(`${location.origin}/graph/${id}`),
      },
      ...(archivedAt
        ? [
            {
              key: "restore",
              label: tr("恢复", "Restore"),
              run: () => void attempt(() => write("graph.restore", { graph: id })),
            },
          ]
        : [
            {
              key: "rename",
              label: tr("改名", "Rename"),
              run: () =>
                openDialog(
                  <Dialog
                    title={tr("改名", "Rename")}
                    submit={tr("保存", "Save")}
                    onSubmit={(form) =>
                      write("graph.update", { graph: id, version, name: textOf(form, "name") })
                    }
                  >
                    <input
                      name="name"
                      className="title"
                      required
                      maxLength={200}
                      data-focus
                      aria-label={tr("名称", "Name")}
                      defaultValue={name}
                    />
                  </Dialog>,
                ),
            },
            {
              key: "archive",
              label: tr("归档", "Archive"),
              run: () => void attempt(() => write("graph.archive", { graph: id })),
            },
          ]),
    ],
  });
}

const UNUSED: ColorName[] = [
  "blue",
  "green",
  "orange",
  "purple",
  "teal",
  "pink",
  "yellow",
  "red",
  "indigo",
  "gray",
];
interface FieldLine extends GraphField {
  id: number;
}
let lastLine = 0;
const lineOf = (field: Partial<GraphField> = {}): FieldLine => ({
  name: "",
  description: "",
  required: false,
  ...field,
  id: ++lastLine,
});

export const editType = (graph: GraphDetail, type?: GraphType) =>
  openDialog(<TypeDialog graph={graph} type={type} />);

function TypeDialog({ graph, type }: { graph: GraphDetail; type: GraphType | undefined }) {
  const [color, setColor] = useState<ColorName>(
    type?.color ??
      UNUSED.find((name) => graph.types.every((other) => other.color !== name)) ??
      "gray",
  );
  const [lines, setLines] = useState(() => (type?.fields ?? []).map(lineOf));
  const change = (id: number, patch: Partial<GraphField>) =>
    setLines(lines.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  return (
    <Dialog
      title={type ? tr("节点类型", "Node type") : tr("新建节点类型", "New node type")}
      submit={type ? tr("保存", "Save") : tr("新建", "Create")}
      onSubmit={(form) => {
        const name = textOf(form, "name");
        const days = textOf(form, "staleDays");
        return write("graph.define", {
          graph: graph.id,
          types: [
            {
              name: type?.name ?? name,
              ...(type && name !== type.name && { rename: name }),
              description: textOf(form, "description"),
              color,
              fields: lines
                .map(({ id: _, ...field }) => ({ ...field, name: field.name.trim() }))
                .filter((field) => field.name),
              staleDays: days ? Number(days) : null,
            },
          ],
        });
      }}
    >
      <input
        name="name"
        className="title"
        required
        maxLength={200}
        data-focus
        aria-label={tr("名称", "Name")}
        placeholder={tr("名称，如 客户", "Name, such as Customer")}
        defaultValue={type?.name}
      />
      <input
        name="description"
        aria-label={tr("说明", "Description")}
        placeholder={tr("什么算这一类", "What belongs to it")}
        defaultValue={type?.description}
      />
      <div className="bare-colors">
        <Colors value={color} onChange={setColor} />
      </div>
      <div className="field-lines">
        {lines.map((line) => (
          <div key={line.id}>
            <input
              aria-label={tr("属性名", "Field name")}
              placeholder={tr("属性名", "Field name")}
              maxLength={100}
              value={line.name}
              onChange={(event) => change(line.id, { name: event.target.value })}
            />
            <input
              aria-label={tr("属性说明", "Field description")}
              placeholder={tr("填什么", "What to fill in")}
              value={line.description}
              onChange={(event) => change(line.id, { description: event.target.value })}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={line.required}
                onChange={(event) => change(line.id, { required: event.target.checked })}
              />
              {tr("必填", "Required")}
            </label>
            <IconButton
              label={tr("移除属性", "Remove field")}
              onClick={() => setLines(lines.filter(({ id }) => id !== line.id))}
            >
              <X />
            </IconButton>
          </div>
        ))}
        <button type="button" className="quiet" onClick={() => setLines([...lines, lineOf()])}>
          <Plus /> {tr("添加属性", "Add field")}
        </button>
      </div>
      <label className="stale-days">
        {tr("每隔多少天须再确认", "Days until it must be confirmed again")}
        <input
          name="staleDays"
          type="number"
          min={1}
          max={3650}
          placeholder={tr("不要求", "Never")}
          defaultValue={type?.staleDays ?? ""}
        />
      </label>
    </Dialog>
  );
}

export const editRelation = (graph: GraphDetail, relation?: GraphRelation) =>
  openDialog(<RelationDialog graph={graph} relation={relation} />);

function RelationDialog({
  graph,
  relation,
}: {
  graph: GraphDetail;
  relation: GraphRelation | undefined;
}) {
  const [from, setFrom] = useState(relation?.from ?? []);
  const [to, setTo] = useState(relation?.to ?? []);
  const names = Object.fromEntries(graph.types.map(({ name }) => [name, name]));
  return (
    <Dialog
      title={relation ? tr("关系", "Relation") : tr("新建关系", "New relation")}
      submit={relation ? tr("保存", "Save") : tr("新建", "Create")}
      onSubmit={(form) => {
        const name = textOf(form, "name");
        return write("graph.define", {
          graph: graph.id,
          relations: [
            {
              name: relation?.name ?? name,
              ...(relation && name !== relation.name && { rename: name }),
              description: textOf(form, "description"),
              from,
              to,
            },
          ],
        });
      }}
    >
      <input
        name="name"
        className="title"
        required
        maxLength={200}
        data-focus
        aria-label={tr("名称", "Name")}
        placeholder={tr("名称，用动词，如 采购", "Name, a verb such as supplies")}
        defaultValue={relation?.name}
      />
      <input
        name="description"
        aria-label={tr("说明", "Description")}
        placeholder={tr("什么时候用它", "When to use it")}
        defaultValue={relation?.description}
      />
      {/* 都不选即不限 */}
      <div className="ends">
        <span>{tr("从", "From")}</span>
        <Chips
          label={tr("起点类型", "Start types")}
          names={names}
          chosen={new Set(from)}
          onChange={setFrom}
        />
        <span>{tr("到", "To")}</span>
        <Chips
          label={tr("终点类型", "End types")}
          names={names}
          chosen={new Set(to)}
          onChange={setTo}
        />
      </div>
    </Dialog>
  );
}

/** 没有在用的类型和关系才能移除。 */
export const removeDefinition = (
  graph: GraphDetail,
  kind: "removeTypes" | "removeRelations",
  name: string,
) => attempt(() => write("graph.define", { graph: graph.id, [kind]: [name] }));
