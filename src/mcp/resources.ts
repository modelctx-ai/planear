import {
  type McpServer,
  ProtocolError,
  ProtocolErrorCode,
  ResourceTemplate,
} from "@modelcontextprotocol/server";
import type { Caller, RecordCall, StepRecord } from "../contract/index.ts";
import {
  type Actor,
  type DocumentRef,
  type Filter,
  type IssueDetail,
  type IssueRef,
  linkSource,
  type Project,
  type SessionRef,
  SignalError,
  type SignalService,
  type View,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { failure, recording } from "./trace.ts";

const MARKDOWN = "text/markdown";
const LISTED = 50;

const UNFINISHED: Filter = {
  field: "phase",
  op: "in",
  values: ["backlog", "todo", "in_progress", "in_review"],
};
const MINE: Filter = { all: [UNFINISHED, { field: "assignee", op: "in", values: ["me"] }] };

/** 可用 @ 引用的只读内容：issue://WEB-42、project://WEB、view://<ID>、document://<ID>。 */
export function registerResources(
  mcp: McpServer,
  service: SignalService,
  caller: Caller,
  record?: RecordCall,
) {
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
      (uri, { key }) => {
        const name = decodeURIComponent(String(key));
        const about = { caller: () => caller, client: undefined, tool: "resources/read" };
        return recording(record, about, async (log) => {
          const step: StepRecord = { operation: `${scheme}://`, input: { [scheme]: name } };
          log.push(step);
          try {
            const text = await source.read(name);
            step.chars = text.length;
            return { contents: [{ uri: uri.href, mimeType: MARKDOWN, text }] };
          } catch (error) {
            step.error = failure(error);
            if (!(error instanceof SignalError)) throw error;
            throw new ProtocolError(ProtocolErrorCode.InvalidParams, error.message, {
              ...error.toJSON(),
            });
          }
        });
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
  add("project", tr("项目", "Projects"), {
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
  add("view", tr("视图", "Views"), {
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
  add("document", tr("文档", "Documents"), {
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
const note = (text: string) => tr(`（${text}）`, ` (${text})`);
const colon = () => tr("：", ": ");
/** Agent 会照抄，因此直接写成链接。 */
const documentLine = (d: Pick<DocumentRef, "id" | "title">) =>
  `- ${linkSource(d.title, `document://${d.id}`)}`;
const line = (i: IssueRef) => `- ${i.identifier} ${i.title}${note(i.phase)}`;
const section = (title: string, body: string | string[]) => {
  const text = Array.isArray(body) ? body.join("\n") : body.trim();
  return text ? [`## ${title}`, text] : [];
};
const listing = (items: IssueRef[], total: number) => [
  ...items.map(line),
  ...(total > items.length
    ? [
        tr(
          `共 ${total} 条，其余用 issue_list 查询。`,
          `${total} in total. Use issue_list for the rest.`,
        ),
      ]
    : []),
];

function issueText(i: IssueDetail): string {
  const facts = [
    tr(`状态：${i.status.name}（${i.phase}）`, `Status: ${i.status.name} (${i.phase})`),
    tr(`优先级：${i.priority}`, `Priority: ${i.priority}`),
    tr(
      `经办人：${i.assignee ? `@${i.assignee.handle}` : "无"}`,
      `Assignee: ${i.assignee ? `@${i.assignee.handle}` : "none"}`,
    ),
    ...(i.claim ? [tr(`领取：${by(i.claim.session)}`, `Claimed by: ${by(i.claim.session)}`)] : []),
    ...(i.labels.length
      ? [
          tr(
            `标签：${i.labels.map((l) => l.name).join("、")}`,
            `Labels: ${i.labels.map((l) => l.name).join(", ")}`,
          ),
        ]
      : []),
    ...(i.milestone ? [tr(`里程碑：${i.milestone.name}`, `Milestone: ${i.milestone.name}`)] : []),
    ...(i.cycle
      ? [
          tr(
            `周期：${i.cycle.teamKey}/${i.cycle.number}`,
            `Cycle: ${i.cycle.teamKey}/${i.cycle.number}`,
          ),
        ]
      : []),
    ...(i.dueDate ? [tr(`截止：${i.dueDate}`, `Due: ${i.dueDate}`)] : []),
    ...(i.parent
      ? [
          tr(
            `父任务：${i.parent.identifier} ${i.parent.title}`,
            `Parent: ${i.parent.identifier} ${i.parent.title}`,
          ),
        ]
      : []),
    ...(i.duplicateOf
      ? [
          tr(
            `重复于：${i.duplicateOf.identifier} ${i.duplicateOf.title}`,
            `Duplicate of: ${i.duplicateOf.identifier} ${i.duplicateOf.title}`,
          ),
        ]
      : []),
  ];
  return [
    `# ${i.identifier} ${i.title}`,
    facts.map((f) => `- ${f}`).join("\n"),
    ...section(tr("描述", "Description"), i.description),
    ...section(tr("验收标准", "Acceptance criteria"), i.acceptance),
    ...section(
      tr(`依赖（${i.dependencies.mode}）`, `Dependencies (${i.dependencies.mode})`),
      i.dependencies.conditions.map((c) => {
        const expected =
          c.field === null
            ? tr("完成", "done")
            : tr(`完成且 ${c.field} = ${c.equals}`, `done with ${c.field} = ${c.equals}`);
        const state = c.satisfied
          ? tr("已满足", "met")
          : tr(`未满足：${c.reason}`, `not met: ${c.reason}`);
        return `- ${c.upstream.identifier} ${expected}${note(state)}`;
      }),
    ),
    ...section(
      tr("链接", "Links"),
      i.links.map((link) => `- [${link.title}](${link.url})`),
    ),
    ...section(tr("文档", "Documents"), i.documents.map(documentLine)),
    ...section(tr("子任务", "Sub-issues"), i.children.map(line)),
    ...section(
      tr("下游", "Downstream"),
      i.dependents.map((d) => {
        const awaits = d.awaits.map((a) => `${a.field} = ${a.equals}`).join(tr("、", ", "));
        return awaits
          ? tr(`${line(d)}，等待结果 ${awaits}`, `${line(d)}, awaiting result ${awaits}`)
          : line(d);
      }),
    ),
    ...section(
      tr("现状", "Progress"),
      i.progress ? `${i.progress.text}${note(by(i.progress.by))}` : "",
    ),
    ...section(
      tr("提问", "Questions"),
      i.questions.map((q) => {
        const answer = q.answers.at(-1);
        const chosen = answer && answer.option !== null ? q.options[answer.option] : undefined;
        const reply = [chosen, answer?.text].filter(Boolean).join(tr("；", "; "));
        return `- ${q.body}${note(answer ? `@${answer.by.handle}${colon()}${reply}` : q.state)}`;
      }),
    ),
    ...section(
      tr("交付", "Deliveries"),
      i.deliveries.map((d) =>
        [
          tr(
            `- 第 ${d.number} 次，${by(d.by)}，${d.state}：${d.note}`,
            `- #${d.number}, ${by(d.by)}, ${d.state}: ${d.note}`,
          ),
          ...d.evidence.map((e) => `  - [${e.title}](${e.url})`),
          ...(d.review?.note
            ? [tr(`  - 结论：${d.review.note}`, `  - Review: ${d.review.note}`)]
            : []),
        ].join("\n"),
      ),
    ),
    ...section(
      tr("人的评论", "Comments by humans"),
      i.humanComments.map((c) => `- ${by(c.by)}${colon()}${c.body}`),
    ),
  ].join("\n\n");
}

const projectText = (p: Project, open: IssueRef[], total: number, documents: DocumentRef[]) =>
  [
    `# ${p.key} ${p.name}`,
    [
      tr(`- 状态：${p.state}`, `- Status: ${p.state}`),
      tr(
        `- 完成：${p.completion.done}/${p.completion.total}`,
        `- Done: ${p.completion.done}/${p.completion.total}`,
      ),
      tr(
        `- 负责人：${p.lead ? `@${p.lead.handle}` : "无"}`,
        `- Lead: ${p.lead ? `@${p.lead.handle}` : "none"}`,
      ),
      ...(p.team
        ? [tr(`- 团队：${p.team.key} ${p.team.name}`, `- Team: ${p.team.key} ${p.team.name}`)]
        : []),
      ...(p.labels.length
        ? [
            tr(
              `- 标签：${p.labels.map((l) => l.name).join("、")}`,
              `- Labels: ${p.labels.map((l) => l.name).join(", ")}`,
            ),
          ]
        : []),
      ...(p.health ? [tr(`- 健康度：${p.health}`, `- Health: ${p.health}`)] : []),
      ...(p.startDate ? [tr(`- 开始：${p.startDate}`, `- Start: ${p.startDate}`)] : []),
      ...(p.targetDate
        ? [tr(`- 目标日期：${p.targetDate}`, `- Target date: ${p.targetDate}`)]
        : []),
      ...(p.progress ? [tr(`- 现状：${p.progress}`, `- Progress: ${p.progress}`)] : []),
    ].join("\n"),
    ...section(tr("目标", "Goal"), p.goal),
    ...section(tr("说明", "Description"), p.description),
    ...section(
      tr("仓库", "Repositories"),
      p.repositories.map((url) => `- ${url}`),
    ),
    ...section(
      tr("链接", "Links"),
      p.links.map((l) => `- [${l.title}](${l.url})`),
    ),
    ...section(
      tr("里程碑", "Milestones"),
      p.milestones.map((m) => {
        const date = m.targetDate ? `${tr("，", ", ")}${m.targetDate}` : "";
        return `- ${m.name}${note(`${m.completion.done}/${m.completion.total}${date}`)}`;
      }),
    ),
    ...section(tr("文档", "Documents"), documents.map(documentLine)),
    ...section(tr("未完成", "Open issues"), listing(open, total)),
  ].join("\n\n");

const viewText = (view: View, items: IssueRef[], total: number) =>
  [
    `# ${view.name}`,
    listing(items, total).join("\n") || tr("没有符合条件的 Issue。", "No matching issues."),
  ].join("\n\n");
