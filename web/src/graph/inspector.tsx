import {
  ArrowLeft,
  ArrowRight,
  Combine,
  Ellipsis,
  Expand,
  ExternalLink,
  EyeOff,
  Link2,
  PencilLine,
  Plus,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type {
  GraphDetail,
  GraphLink,
  GraphNeighbor,
  GraphNode,
  GraphNodeDetail,
  GraphNodeRef,
  ResultFields,
} from "../../../src/contract/index.ts";
import { readInner } from "../../../src/contract/inner-links.ts";
import { TextLink } from "../common/links.tsx";
import { Markdown } from "../common/markdown.tsx";
import { createIssue } from "../issue/create.tsx";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { innerPath, useAddresses } from "../lib/links.ts";
import { issuePath } from "../lib/paths.ts";
import { Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { copy, openMenu } from "../ui/overlay.tsx";
import { Loading } from "../ui/page.tsx";
import { TypeDot } from "./define.tsx";
import { deleteLink, deleteNode, editLink, editNode, linkMenu, openMergeMenu } from "./edit.tsx";

/** 正文里引用节点的写法。 */
export const nodeText = ({ id, name }: Pick<GraphNodeRef, "id" | "name">) =>
  `[${name.replaceAll(/[\\[\]]/g, "\\$&")}](/node/${id})`;

const URL_VALUE = /^https?:\/\/\S+$/;
/** 值是网址或站内地址时可以点开。 */
function FieldText({ text }: { text: string }) {
  useAddresses();
  const inner = readInner(text)?.path ?? (URL_VALUE.test(text) ? innerPath(text) : null);
  if (inner)
    return (
      <TextLink href={inner} bare>
        {text}
      </TextLink>
    );
  if (!URL_VALUE.test(text)) return text;
  return (
    <a href={text} target="_blank" rel="noreferrer">
      {text}
    </a>
  );
}
const Fields = ({ fields }: { fields: ResultFields }) => {
  const entries = Object.entries(fields);
  if (!entries.length) return null;
  return (
    <dl className="node-fields">
      {entries.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            {typeof value === "boolean" ? (
              value ? (
                tr("是", "Yes")
              ) : (
                tr("否", "No")
              )
            ) : (
              <FieldText text={String(value)} />
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
};

/** 数据从哪来、什么时候确认过。 */
const Origin = ({ source, confirmedAt }: Pick<GraphNode, "source" | "confirmedAt">) => (
  <p className="node-origin" title={tr("数据来源与确认时间", "Source and when it was confirmed")}>
    {source &&
      (URL_VALUE.test(source) ? (
        <a href={source} target="_blank" rel="noreferrer" className="truncate">
          {source}
        </a>
      ) : (
        <span className="truncate">{source}</span>
      ))}
    <Time at={confirmedAt} />
  </p>
);

function Panel({
  tools,
  close,
  children,
}: {
  tools: ReactNode;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <aside className="inspector" aria-label={tr("详情", "Details")}>
      <header>
        {tools}
        <span className="grow" />
        <IconButton label={tr("关闭", "Close")} onClick={close}>
          <X />
        </IconButton>
      </header>
      {children}
    </aside>
  );
}

interface Shared {
  graph: GraphDetail;
  /** 在画面上看另一个节点。 */
  open: (id: string) => unknown;
  close: () => void;
}

export function NodePanel({
  id,
  graph,
  expand,
  hide,
  open,
  close,
}: Shared & { id: string; expand: () => void; hide: () => void }) {
  const { data: node, error } = useRead("graph.node", { node: id });
  const editable = !graph.archivedAt && node && !node.deletedAt;
  if (!node)
    return (
      <Panel tools={null} close={close}>
        <Loading error={error} />
      </Panel>
    );
  const groups = new Map<string, GraphNeighbor[]>();
  for (const link of node.links) {
    const group = `${link.direction} ${link.relation}`;
    groups.set(group, [...(groups.get(group) ?? []), link]);
  }
  return (
    <Panel
      close={close}
      tools={
        <>
          <IconButton label={tr("展开相连的", "Expand")} onClick={expand}>
            <Expand />
          </IconButton>
          <IconButton label={tr("从画面移走", "Hide")} onClick={hide}>
            <EyeOff />
          </IconButton>
          {editable && (
            <IconButton label={tr("编辑", "Edit")} onClick={() => editNode(graph, node)}>
              <PencilLine />
            </IconButton>
          )}
          <IconButton
            label={tr("更多操作", "More actions")}
            onClick={(event) =>
              openNodeActions(graph, node, event.currentTarget, Boolean(editable), open)
            }
          >
            <Ellipsis />
          </IconButton>
        </>
      }
    >
      <h2>{node.name}</h2>
      <p className="node-type">
        <TypeDot type={graph.types.find(({ name }) => name === node.type)} />
        {node.type}
        {node.key !== node.name && <span className="muted truncate">{node.key}</span>}
        {node.deletedAt && <span className="muted">{tr("已删除", "Deleted")}</span>}
      </p>
      <Fields fields={node.fields} />
      {node.body && <Markdown text={node.body} />}
      {[...groups].map(([group, links]) => {
        const [{ direction, relation } = { direction: "out", relation: "" }] = links;
        return (
          <section key={group}>
            <h3>
              {direction === "out" ? <ArrowRight /> : <ArrowLeft />}
              {relation}
              {links.length > 1 && <span className="count">{links.length}</span>}
            </h3>
            {links.map(({ node: other }) => (
              <button
                key={other.id}
                type="button"
                className="bare node-name"
                onClick={() => open(other.id)}
              >
                <TypeDot type={graph.types.find(({ name }) => name === other.type)} />
                <span className="truncate">{other.name}</span>
              </button>
            ))}
          </section>
        );
      })}
      {editable && graph.relations.length > 0 && (
        <button
          type="button"
          className="quiet"
          onClick={(event) =>
            openMenu({
              anchor: event.currentTarget,
              ...linkMenu(graph, node, (other) => open(other.id)),
            })
          }
        >
          <Plus /> {tr("添加关系", "Add link")}
        </button>
      )}
      <Mentions of={node} />
      <Origin {...node} />
    </Panel>
  );
}

/** 哪些任务、文档和讨论提到了它。 */
function Mentions({ of: { mentions } }: { of: GraphNodeDetail }) {
  const { data: projects = [] } = useRead("project.list", {});
  if (!mentions.length) return null;
  return (
    <section>
      <h3>{tr("提到它的", "Mentioned in")}</h3>
      {mentions.map(({ source, issue, document, discussion, projectUpdate }) => {
        const key = `${source.kind} ${source.id}`;
        if (issue)
          return (
            <Link key={key} href={issuePath(issue)} className="ref">
              <PhaseIcon phase={issue.phase} />
              <span className="truncate">{issue.title}</span>
            </Link>
          );
        if (document)
          return (
            <Link key={key} href={`/document/${document.id}`} className="ref">
              <span className="truncate">{document.title}</span>
            </Link>
          );
        const at = discussion ?? projectUpdate;
        const project = projects.find(({ id }) => id === at?.projectId);
        if (!project) return null;
        return (
          <Link
            key={key}
            href={`/project/${project.key}${discussion ? `/discussions/${discussion.id}` : ""}`}
            className="ref"
          >
            <span className="truncate">{discussion?.title ?? project.name}</span>
          </Link>
        );
      })}
    </section>
  );
}

function openNodeActions(
  graph: GraphDetail,
  node: GraphNodeDetail,
  anchor: Element,
  editable: boolean,
  open: (id: string) => unknown,
) {
  openMenu({
    anchor,
    placeholder: node.name,
    plain: true,
    items: [
      {
        key: "issue",
        label: tr("新建任务提到它", "New issue about this"),
        icon: <SquarePen />,
        run: () => void createIssue({ content: { description: `${nodeText(node)}\n\n` } }),
      },
      {
        key: "copy",
        label: tr("复制引用", "Copy reference"),
        icon: <Link2 />,
        run: () => void copy(nodeText(node)),
      },
      {
        key: "alone",
        label: tr("只看它的周围", "Show only its surroundings"),
        icon: <ExternalLink />,
        href: `/node/${node.id}`,
        run: () => navigate(`/node/${node.id}`),
      },
      ...(editable
        ? [
            {
              key: "merge",
              label: tr("并入另一个…", "Merge into…"),
              icon: <Combine />,
              section: 1,
              run: () => void openMergeMenu(graph, node, anchor, (into) => open(into.id)),
            },
            {
              key: "delete",
              label: tr("删除", "Delete"),
              icon: <Trash2 />,
              section: 1,
              danger: true,
              run: () => void deleteNode(graph, node),
            },
          ]
        : []),
    ],
  });
}

export function LinkPanel({
  link,
  graph,
  ends,
  open,
  close,
}: Shared & { link: GraphLink; ends: GraphNode[] }) {
  const end = (key: string) => {
    const node = ends.find((one) => one.key === key);
    return (
      node && (
        <button type="button" className="bare node-name" onClick={() => open(node.id)}>
          <TypeDot type={graph.types.find(({ name }) => name === node.type)} />
          <span className="truncate">{node.name}</span>
        </button>
      )
    );
  };
  return (
    <Panel
      close={close}
      tools={
        !graph.archivedAt && (
          <>
            <IconButton label={tr("编辑属性", "Edit fields")} onClick={() => editLink(graph, link)}>
              <PencilLine />
            </IconButton>
            <IconButton
              label={tr("删除关系", "Delete link")}
              onClick={async () => {
                if (await deleteLink(graph, link)) close();
              }}
            >
              <Trash2 />
            </IconButton>
          </>
        )
      }
    >
      <h2>{link.relation}</h2>
      <section>
        {end(link.from)}
        {end(link.to)}
      </section>
      <Fields fields={link.fields} />
      <Origin {...link} />
    </Panel>
  );
}
