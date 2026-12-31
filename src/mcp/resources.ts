import {
  type McpServer,
  ProtocolError,
  ProtocolErrorCode,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import {
  type Actor,
  type DocumentRef,
  type Filter,
  type IssueDetail,
  type IssueRef,
  type Project,
  type SessionRef,
  SignalError,
  type SignalService,
  type View,
} from "../contract/index.ts";
import type { Caller } from "./tools.ts";

const MARKDOWN = "text/markdown";
const LISTED = 50;

const UNFINISHED: Filter = {
  field: "phase",
  op: "in",
  values: ["backlog", "todo", "in_progress", "in_review"],
};
const MINE: Filter = { all: [UNFINISHED, { field: "assignee", op: "in", values: ["me"] }] };

/** 可用 @ 引用的只读内容：issue://WEB-42、project://WEB、view://<ID>、document://<ID>。 */
export function registerResources(mcp: McpServer, service: SignalService, caller: Caller) {
  // 读取不区分会话。
  const actor: Actor = { ...caller, session: caller.session ?? { key: "" } };

  const add = (
    scheme: string,
    title: string,
    source: {
      list: () => Promise<{ key: string; name: string }[]>;
      complete: (value: string) => Promise<string[]>;
      read: (key: string) => Promise<string>;
    },
  ) =>
    mcp.registerResource(
      scheme,
      new ResourceTemplate(`${scheme}://{key}`, {
        list: async () => ({
          resources: (await source.list()).map(({ key, name }) => ({
            uri: `${scheme}://${key}`,
            name,
            mimeType: MARKDOWN,
          })),
        }),
        complete: { key: source.complete },
      }),
      { title, mimeType: MARKDOWN },
      async (uri, { key }) => {
        try {
          const text = await source.read(decodeURIComponent(String(key)));
          return { contents: [{ uri: uri.href, mimeType: MARKDOWN, text }] };
        } catch (error) {
          if (!(error instanceof SignalError)) throw error;
          throw new ProtocolError(ProtocolErrorCode.InvalidParams, error.message, {
            ...error.toJSON(),
          });
        }
      },
    );

  const search = async (filter: Filter, limit = LISTED) =>
    (await service.query(actor, "issue.list", { filter, limit })).data;

  add("issue", "Issue", {
    list: async () =>
      (await search(MINE)).items.map((i) => ({
        key: i.identifier,
        name: `${i.identifier} ${i.title}`,
      })),
    complete: async (value) =>
      value.trim()
        ? (await search({ field: "text", op: "matches", value })).items.map((i) => i.identifier)
        : (await search(MINE)).items.map((i) => i.identifier),
    read: async (issue) => issueText((await service.query(actor, "issue.get", { issue })).data),
  });

  const projects = async () => (await service.query(actor, "project.list", {})).data;
  add("project", "项目", {
    list: async () => (await projects()).map((p) => ({ key: p.key, name: `${p.key} ${p.name}` })),
    complete: async (value) =>
      (await projects()).map((p) => p.key).filter((k) => k.startsWith(value.toUpperCase())),
    read: async (project) => {
      const { data } = await service.query(actor, "project.get", { project });
      const filter: Filter = {
        all: [UNFINISHED, { field: "project", op: "in", values: [data.id] }],
      };
      const open = await search(filter);
      const { data: documents } = await service.query(actor, "document.list", { project });
      return projectText(data, open.items, open.total, documents.items);
    },
  });

  const views = async () => (await service.query(actor, "view.list", {})).data;
  add("view", "视图", {
    list: async () => (await views()).map((v) => ({ key: v.id, name: v.name })),
    complete: async (value) =>
      (await views()).map((v) => v.id).filter((id) => id.startsWith(value)),
    read: async (id) => {
      const { data: view } = await service.query(actor, "view.get", { view: id });
      const { data } = await service.query(actor, "view.issues", { view: id, limit: LISTED });
      return viewText(view, data.items, data.total);
    },
  });

  const documents = async (search?: string) =>
    (await service.query(actor, "document.list", search ? { search } : {})).data.items;
  add("document", "文档", {
    list: async () => (await documents()).map((d) => ({ key: d.id, name: d.title })),
    complete: async (value) => {
      const word = value.trim();
      const found = word.startsWith("doc_") ? await documents() : await documents(word);
      return found.map((d) => d.id).filter((id) => !word.startsWith("doc_") || id.startsWith(word));
    },
    read: async (document) => {
      const { data } = await service.query(actor, "document.get", { document });
      return `# ${data.title}\n\n${data.body}`;
    },
  });
}

const by = ({ member, name, key }: SessionRef) =>
  member.kind === "human" ? `@${member.handle}` : `@${member.handle}/${name ?? key}`;
const documentLine = (d: Pick<DocumentRef, "id" | "title">) => `- ${d.title}（document://${d.id}）`;
const line = (i: IssueRef) => `- ${i.identifier} ${i.title}（${i.phase}）`;
const section = (title: string, body: string | string[]) => {
  const text = Array.isArray(body) ? body.join("\n") : body.trim();
  return text ? [`## ${title}`, text] : [];
};
const listing = (items: IssueRef[], total: number) => [
  ...items.map(line),
  ...(total > items.length ? [`共 ${total} 条，其余用 issue_list 查询。`] : []),
];

function issueText(i: IssueDetail): string {
  const facts = [
    `状态：${i.status.name}（${i.phase}）`,
    `优先级：${i.priority}`,
    `经办人：${i.assignee ? `@${i.assignee.handle}` : "无"}`,
    ...(i.claim ? [`领取：${by(i.claim.session)}`] : []),
    ...(i.labels.length ? [`标签：${i.labels.map((l) => l.name).join("、")}`] : []),
    ...(i.milestone ? [`里程碑：${i.milestone.name}`] : []),
    ...(i.cycle ? [`周期：${i.cycle.teamKey}/${i.cycle.number}`] : []),
    ...(i.dueDate ? [`截止：${i.dueDate}`] : []),
    ...(i.parent ? [`父任务：${i.parent.identifier} ${i.parent.title}`] : []),
    ...(i.duplicateOf ? [`重复于：${i.duplicateOf.identifier} ${i.duplicateOf.title}`] : []),
  ];
  return [
    `# ${i.identifier} ${i.title}`,
    facts.map((f) => `- ${f}`).join("\n"),
    ...section("描述", i.description),
    ...section("验收标准", i.acceptance),
    ...section(
      `依赖（${i.dependencies.mode}）`,
      i.dependencies.conditions.map((c) => {
        const expected = c.field === null ? "完成" : `完成且 ${c.field} = ${c.equals}`;
        const state = c.satisfied ? "已满足" : `未满足：${c.reason}`;
        return `- ${c.upstream.identifier} ${expected}（${state}）`;
      }),
    ),
    ...section(
      "链接",
      i.links.map((link) => `- [${link.title}](${link.url})`),
    ),
    ...section("文档", i.documents.map(documentLine)),
    ...section("子任务", i.children.map(line)),
    ...section(
      "下游",
      i.dependents.map((d) => {
        const awaits = d.awaits.map((a) => `${a.field} = ${a.equals}`).join("、");
        return awaits ? `${line(d)}，等待结果 ${awaits}` : line(d);
      }),
    ),
    ...section("现状", i.progress ? `${i.progress.text}（${by(i.progress.by)}）` : ""),
    ...section(
      "提问",
      i.questions.map((q) => {
        const answer = q.answers.at(-1);
        const chosen = answer && answer.option !== null ? q.options[answer.option] : undefined;
        const reply = [chosen, answer?.text].filter(Boolean).join("；");
        return `- ${q.body}（${answer ? `@${answer.by.handle}：${reply}` : q.state}）`;
      }),
    ),
    ...section(
      "交付",
      i.deliveries.map((d) =>
        [
          `- 第 ${d.number} 次，${by(d.by)}，${d.state}：${d.note}`,
          ...d.evidence.map((e) => `  - [${e.title}](${e.url})`),
          ...(d.review?.note ? [`  - 结论：${d.review.note}`] : []),
        ].join("\n"),
      ),
    ),
    ...section(
      "人的评论",
      i.humanComments.map((c) => `- ${by(c.by)}：${c.body}`),
    ),
  ].join("\n\n");
}

const projectText = (p: Project, open: IssueRef[], total: number, documents: DocumentRef[]) =>
  [
    `# ${p.key} ${p.name}`,
    [
      `- 状态：${p.state}`,
      `- 完成：${p.completion.done}/${p.completion.total}`,
      `- 负责人：${p.lead ? `@${p.lead.handle}` : "无"}`,
      ...(p.team ? [`- 团队：${p.team.key} ${p.team.name}`] : []),
      ...(p.labels.length ? [`- 标签：${p.labels.map((l) => l.name).join("、")}`] : []),
      ...(p.health ? [`- 健康度：${p.health}`] : []),
      ...(p.startDate ? [`- 开始：${p.startDate}`] : []),
      ...(p.targetDate ? [`- 目标日期：${p.targetDate}`] : []),
      ...(p.progress ? [`- 现状：${p.progress}`] : []),
    ].join("\n"),
    ...section("目标", p.goal),
    ...section("说明", p.description),
    ...section(
      "链接",
      p.links.map((l) => `- [${l.title}](${l.url})`),
    ),
    ...section(
      "里程碑",
      p.milestones.map((m) => {
        const date = m.targetDate ? `，${m.targetDate}` : "";
        return `- ${m.name}（${m.completion.done}/${m.completion.total}${date}）`;
      }),
    ),
    ...section("文档", documents.map(documentLine)),
    ...section("未完成", listing(open, total)),
  ].join("\n\n");

const viewText = (view: View, items: IssueRef[], total: number) =>
  [`# ${view.name}`, listing(items, total).join("\n") || "没有符合条件的 Issue。"].join("\n\n");
