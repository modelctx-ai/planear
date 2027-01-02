import { ArrowRight, Plus, X } from "lucide-react";
import type { GraphDetail, GraphRelation } from "../../../src/contract/index.ts";
import { Editable } from "../common/editable.tsx";
import { Markdown } from "../common/markdown.tsx";
import { write } from "../lib/api.ts";
import { list, plural, tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { editRelation, editType, removeDefinition, TypeDot } from "./define.tsx";

const ANY = tr("任意", "Any");

/** 图谱的说明、节点类型与关系。 */
export function Structure({ graph }: { graph: GraphDetail }) {
  const editable = !graph.archivedAt;
  const Ends = ({ names }: { names: string[] }) =>
    names.length ? (
      names.map((name) => (
        <span key={name} className="end">
          <TypeDot type={graph.types.find((type) => type.name === name)} />
          {name}
        </span>
      ))
    ) : (
      <span className="muted">{ANY}</span>
    );
  const ends = ({ from, to }: GraphRelation) => (
    <>
      <Ends names={from} />
      <ArrowRight className="muted" />
      <Ends names={to} />
    </>
  );
  return (
    <div className="settings structure">
      {editable ? (
        <Editable
          label={tr("说明", "Description")}
          value={graph.description}
          version={graph.version}
          save={(description, version) =>
            write("graph.update", { graph: graph.id, version, description })
          }
        />
      ) : (
        graph.description && <Markdown text={graph.description} />
      )}
      <section>
        <h2>
          {tr("节点类型", "Node types")}
          <span className="grow" />
          {editable && (
            <IconButton label={tr("新建节点类型", "New node type")} onClick={() => editType(graph)}>
              <Plus />
            </IconButton>
          )}
        </h2>
        {graph.types.length > 0 && (
          <div className="card">
            {graph.types.map((type) => (
              <div key={type.id} className="line">
                <button
                  type="button"
                  className="bare definition"
                  disabled={!editable}
                  title={type.description || undefined}
                  onClick={() => editType(graph, type)}
                >
                  <TypeDot type={type} />
                  <span>{type.name}</span>
                  <span className="muted truncate">
                    {list(type.fields.map(({ name }) => name))}
                  </span>
                </button>
                {type.staleDays && (
                  <span className="muted" title={tr("确认周期", "Confirm every")}>
                    {tr(`${type.staleDays} 天`, plural(type.staleDays, "day"))}
                  </span>
                )}
                {type.nodes > 0 || !editable ? (
                  <span className="count">{type.nodes}</span>
                ) : (
                  <IconButton
                    label={tr("移除", "Remove")}
                    onClick={() => void removeDefinition(graph, "removeTypes", type.name)}
                  >
                    <X />
                  </IconButton>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
      <section>
        <h2>
          {tr("关系", "Relations")}
          <span className="grow" />
          {editable && (
            <IconButton label={tr("新建关系", "New relation")} onClick={() => editRelation(graph)}>
              <Plus />
            </IconButton>
          )}
        </h2>
        {graph.relations.length > 0 && (
          <div className="card">
            {graph.relations.map((relation) => (
              <div key={relation.id} className="line">
                <button
                  type="button"
                  className="bare definition"
                  disabled={!editable}
                  title={relation.description || undefined}
                  onClick={() => editRelation(graph, relation)}
                >
                  <span>{relation.name}</span>
                  <span className="ends-line">{ends(relation)}</span>
                </button>
                {relation.links > 0 || !editable ? (
                  <span className="count">{relation.links}</span>
                ) : (
                  <IconButton
                    label={tr("移除", "Remove")}
                    onClick={() => void removeDefinition(graph, "removeRelations", relation.name)}
                  >
                    <X />
                  </IconButton>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
