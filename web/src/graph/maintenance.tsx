import { Check, CircleCheck, Combine, SquarePen } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import type {
  GraphDetail,
  GraphNodeRef,
  GraphProblem,
  GraphProblemKind,
} from "../../../src/contract/index.ts";
import { createIssue } from "../issue/create.tsx";
import { useRead, write } from "../lib/api.ts";
import { list, tr } from "../lib/i18n.ts";
import { Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { attempt } from "../ui/overlay.tsx";
import { Empty, Loading } from "../ui/page.tsx";
import { TypeDot } from "./define.tsx";
import { openKeepMenu } from "./edit.tsx";
import { nodeText } from "./inspector.tsx";

const KINDS: Record<GraphProblemKind, string> = {
  stale: tr("过期未确认", "Not confirmed in time"),
  missing_field: tr("缺少必填属性", "Missing required fields"),
  unknown_field: tr("属性未定义", "Undefined fields"),
  wrong_ends: tr("关系两端类型不符", "Links between the wrong types"),
  duplicate: tr("疑似重复", "Likely duplicates"),
  isolated: tr("没有关系", "No links"),
};
const SHOWN = 500;
/** 交给任务时列出几个，其余由做的人用 graph.problems 取。 */
const LISTED = 30;

/** 问题所在，如缺的属性、哪种关系。 */
const factOf = ({ fields, relation }: GraphProblem) => relation ?? list(fields);

/** 把一类问题交给任务，正文里逐个引用节点。 */
function createProblemIssue(
  graph: GraphDetail,
  kind: GraphProblemKind,
  items: GraphProblem[],
  count: number,
) {
  const lines = items.slice(0, LISTED).map((problem) => {
    const fact = factOf(problem);
    return `- ${list(problem.nodes.map(nodeText))}${fact && tr(`：${fact}`, `: ${fact}`)}`;
  });
  const rest = count - lines.length;
  if (rest > 0) lines.push(tr(`- 另有 ${rest} 处`, `- ${rest} more`));
  const link = `[${graph.name}](/graph/${graph.id}/maintenance)`;
  return createIssue({
    content: {
      title: tr(
        `维护图谱“${graph.name}”：${KINDS[kind]}`,
        `Maintain “${graph.name}”: ${KINDS[kind]}`,
      ),
      description: `${link}\n\n${lines.join("\n")}`,
    },
  });
}

export function Maintenance({ graph }: { graph: GraphDetail }) {
  const { data, error } = useRead("graph.problems", { graph: graph.id, limit: SHOWN });
  if (!data) return <Loading error={error} />;
  if (!data.counts.length)
    return <Empty icon={<CircleCheck />}>{tr("没有要维护的", "Nothing to maintain")}</Empty>;
  const editable = !graph.archivedAt;
  const confirm = (node: GraphNodeRef) =>
    attempt(() => write("graph.apply", { graph: graph.id, nodes: [{ key: node.key }] }));
  const action = (problem: GraphProblem): ReactNode => {
    const [node] = problem.nodes;
    if (!editable || !node) return null;
    if (problem.kind === "duplicate")
      return (
        <IconButton
          label={tr("合并", "Merge")}
          onClick={(event) => openKeepMenu(graph, problem.nodes, event.currentTarget)}
        >
          <Combine />
        </IconButton>
      );
    if (problem.kind === "stale")
      return (
        <IconButton label={tr("仍然有效", "Still valid")} onClick={() => void confirm(node)}>
          <Check />
        </IconButton>
      );
    return null;
  };
  return (
    <div className="list">
      {data.counts.map(({ kind, count }) => {
        const items = data.items.filter((problem) => problem.kind === kind);
        return (
          <section key={kind}>
            <h2 className="group">
              {KINDS[kind]} <span className="count">{count}</span>
              <span className="grow" />
              <IconButton
                label={tr("新建任务处理这些", "New issue for these")}
                onClick={() => void createProblemIssue(graph, kind, items, count)}
              >
                <SquarePen />
              </IconButton>
            </h2>
            {items.map((problem) => (
              <div
                key={problem.nodes.map(({ id }) => id).join() + problem.relation}
                className="row"
              >
                <span className="problem-nodes">
                  {problem.nodes.map((node) => (
                    <Link key={node.id} href={`/node/${node.id}`} className="node-name">
                      <TypeDot type={graph.types.find(({ name }) => name === node.type)} />
                      <span className="truncate">{node.name}</span>
                    </Link>
                  ))}
                </span>
                <span className="muted truncate">{factOf(problem)}</span>
                <span className="grow" />
                {problem.confirmedAt && (
                  <span className="updated">
                    <Time at={problem.confirmedAt} />
                  </span>
                )}
                {action(problem)}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
