import { type RawBuilder, sql } from "kysely";
import type { QueryArgs, SearchHit, SearchKind, searchQueries } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { containsWords } from "../filter/index.ts";
import { unique } from "../lookup.ts";
import { findIssue, findProject } from "../refs.ts";
import type { Readers } from "./context.ts";
import { loadDeliveries } from "./delivery.ts";
import { loadIssueRefs } from "./issue-ref.ts";
import { answerText, loadQuestions } from "./question.ts";

/** 每类内容的来源。title、body 为参与匹配的列，at 为最近活动时间。 */
interface Source {
  from: RawBuilder<unknown>;
  id: string;
  title: string;
  body: string;
  at: string;
  projectId: string;
  issueId?: string;
  discussionId?: string;
  /** 标题只用于显示，不参与匹配。 */
  titleIsContext?: boolean;
  /** 另外参与匹配的列。 */
  also?: string[];
  /** 同为正文命中时谁在前，大的在前。默认为 0。 */
  rank?: string;
}

const SOURCES: Record<SearchKind, Source> = {
  project: {
    from: sql`(select * from project where archived_at is null) p`,
    id: "p.id",
    title: "p.name",
    body: "p.description",
    at: "p.updated_at",
    projectId: "p.id",
    also: ["p.key", "p.goal"],
  },
  issue: {
    from: sql`(select * from issue where deleted_at is null) i`,
    id: "i.id",
    title: "i.title",
    body: "i.description",
    at: "i.updated_at",
    projectId: "i.project_id",
    issueId: "i.id",
  },
  // 历次答复都参与匹配，结果总是给出当前答复，因此搜旧答复的写法也能找到新的。
  question: {
    from: sql`(select q.*, (select string_agg(a.text, ' ') from question_answer a
          where a.question_id = q.id) as answers,
        coalesce((select max(a.created_at) from question_answer a where a.question_id = q.id),
          q.created_at) as active_at,
        case q.state when 'answered' then 2 else 1 end as rank
      from question q where q.state <> 'withdrawn') q
      join issue i on i.id = q.issue_id and i.deleted_at is null`,
    id: "q.id",
    title: "i.title",
    body: "q.body",
    at: "q.active_at",
    projectId: "i.project_id",
    issueId: "i.id",
    titleIsContext: true,
    also: ["q.options", "q.answers"],
    rank: "q.rank",
  },
  delivery: {
    from: sql`(select d.*, i.title, i.project_id,
        d.note || coalesce((select ' ' || string_agg(f.name || ': ' || f.value, ' ')
          from result_field f where f.delivery_id = d.id), '')
          || coalesce((select ' ' || r.note from review r where r.delivery_id = d.id), '') as body,
        case when i.accepted_delivery_id = d.id then 2 else 1 end as rank
      from delivery d join issue i on i.id = d.issue_id and i.deleted_at is null
      where d.state <> 'withdrawn') d`,
    id: "d.id",
    title: "d.title",
    body: "d.body",
    at: "d.created_at",
    projectId: "d.project_id",
    issueId: "d.issue_id",
    titleIsContext: true,
    also: ["d.evidence"],
    rank: "d.rank",
  },
  document: {
    from: sql`(select * from document where archived_at is null) d`,
    id: "d.id",
    title: "d.title",
    body: "d.body",
    at: "d.updated_at",
    projectId: "d.project_id",
  },
  discussion: {
    from: sql`discussion s join project p on p.id = s.project_id and p.deleted_at is null`,
    id: "s.id",
    title: "s.title",
    body: "s.body",
    at: "s.updated_at",
    projectId: "s.project_id",
    discussionId: "s.id",
  },
  comment: {
    from: sql`comment c join issue i on i.id = c.issue_id and i.deleted_at is null`,
    id: "c.id",
    title: "i.title",
    body: "c.body",
    at: "c.created_at",
    projectId: "i.project_id",
    issueId: "i.id",
    titleIsContext: true,
  },
  discussion_comment: {
    from: sql`discussion_comment r join discussion s on s.id = r.discussion_id
      join project p on p.id = s.project_id and p.deleted_at is null`,
    id: "r.id",
    title: "s.title",
    body: "r.body",
    at: "r.created_at",
    projectId: "s.project_id",
    discussionId: "s.id",
    titleIsContext: true,
  },
  project_update: {
    from: sql`project_update u join project p on p.id = u.project_id and p.deleted_at is null`,
    id: "u.id",
    title: "p.name",
    body: "u.body",
    at: "u.created_at",
    projectId: "u.project_id",
    titleIsContext: true,
  },
  graph_node: {
    from: sql`(select n.*, null as project_id,
        (select string_agg(f.value, ' ') from graph_node_field f where f.node_id = n.id) as fields
      from graph_node n join graph g on g.id = n.graph_id and g.archived_at is null
      where n.deleted_at is null) n`,
    id: "n.id",
    title: "n.name",
    body: "n.body",
    at: "n.updated_at",
    projectId: "n.project_id",
    also: ["n.key", "n.fields"],
  },
};

interface Found {
  kind: SearchKind;
  id: string;
  title: string;
  body: string;
  at: string;
  project_id: string | null;
  issue_id: string | null;
  discussion_id: string | null;
  /** 标题命中为 3，生效的答复和交付为 2，其余提问和交付为 1。 */
  rank: number;
}

async function findIn(
  db: Db,
  kind: SearchKind,
  query: string,
  projectId: string | null,
  limit: number,
): Promise<Found[]> {
  const source = SOURCES[kind];
  const column = (name: string | undefined) => (name ? sql.ref(name) : sql`null`);
  const inTitle = containsWords(query, [source.title]);
  const where = containsWords(query, [
    ...(source.titleIsContext ? [] : [source.title]),
    source.body,
    ...(source.also ?? []),
  ]);
  const own = source.rank ? sql.ref(source.rank) : sql`0`;
  const { rows } = await sql<Omit<Found, "kind">>`
    select ${sql.ref(source.id)} as id, ${sql.ref(source.title)} as title,
      ${sql.ref(source.body)} as body, ${sql.ref(source.at)} as at,
      ${sql.ref(source.projectId)} as project_id, ${column(source.issueId)} as issue_id,
      ${column(source.discussionId)} as discussion_id,
      ${source.titleIsContext ? own : sql`case when ${inTitle} then 3 else ${own} end`} as rank
    from ${source.from}
    where ${where} and ${projectId ? sql`${sql.ref(source.projectId)} = ${projectId}` : sql`1 = 1`}
    order by rank desc, at desc, id
    limit ${limit}`.execute(db);
  return rows.map((row) => ({ ...row, kind }));
}

const EXCERPT = 120;
/** 从首个命中的词附近截取。只在标题命中时取正文开头。 */
function excerptOf(body: string, query: string): string {
  const text = body.replace(/\s+/g, " ").trim();
  const lower = text.toLowerCase();
  const places = query
    .toLowerCase()
    .split(/\s+/)
    .map((word) => lower.indexOf(word))
    .filter((index) => index >= 0);
  const start = Math.max(0, Math.min(...places, text.length) - 30);
  const from = places.length ? start : 0;
  const end = from + EXCERPT;
  return `${from ? "…" : ""}${text.slice(from, end)}${end < text.length ? "…" : ""}`;
}

/** 编号完全一致的任务，含移到其他项目之前的编号。 */
async function exactIssue(db: Db, query: string): Promise<string | null> {
  if (!/^[a-z][a-z0-9]*-\d{1,9}$/i.test(query)) return null;
  try {
    return (await findIssue(db, query)).id;
  } catch (error) {
    if (error instanceof SignalError) return null;
    throw error;
  }
}

const clip = (text: string) => (text.length > 200 ? `${text.slice(0, 200)}…` : text);

/** 提问和交付命中的是正式结论，带上当前答复、生效的交付和还缺什么。 */
async function conclusions(db: Db, hits: Found[]) {
  const formal = hits.filter((hit) => hit.kind === "question" || hit.kind === "delivery");
  const issueIds = unique(formal.map((hit) => hit.issue_id));
  const accepted = issueIds.length
    ? await db
        .selectFrom("issue")
        .select(["id", "accepted_delivery_id"])
        .where("id", "in", issueIds)
        .execute()
    : [];
  const found = new Map<string, Pick<SearchHit, "answer" | "delivery" | "missing">>();
  for (const { kind, id, issue_id } of formal) {
    const effectiveId = accepted.find((issue) => issue.id === issue_id)?.accepted_delivery_id;
    const deliveryId = kind === "delivery" ? id : effectiveId;
    const [delivery] = deliveryId ? await loadDeliveries(db, { deliveryId }) : [];
    const [question] = kind === "question" ? await loadQuestions(db, { questionId: id }) : [];
    const last = question?.answers.at(-1);
    found.set(id, {
      answer: question
        ? {
            state: question.state,
            version: last?.version ?? null,
            text: last ? clip(answerText(question, last)) : null,
          }
        : null,
      delivery: delivery
        ? {
            id: delivery.id,
            number: delivery.number,
            state: delivery.state,
            effective: delivery.id === effectiveId,
            answersChangedSince: question
              ? (last?.at ?? "") > delivery.createdAt
              : delivery.answersChangedSince,
          }
        : null,
      missing: [
        ...(question && !last ? (["answer"] as const) : []),
        ...(effectiveId ? [] : (["accepted_delivery"] as const)),
      ],
    });
  }
  return found;
}

async function search(db: Db, args: QueryArgs<"search">): Promise<SearchHit[]> {
  const kinds = args.kinds ?? (Object.keys(SOURCES) as SearchKind[]);
  const projectId = args.project ? (await findProject(db, args.project)).id : null;
  const found: Found[] = [];
  for (const kind of kinds) {
    found.push(...(await findIn(db, kind, args.query, projectId, args.limit)));
  }
  found.sort((a, b) => b.rank - a.rank || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const exact = kinds.includes("issue") ? await exactIssue(db, args.query) : null;
  if (exact) {
    const issue = await findIssue(db, exact);
    if (!projectId || issue.project_id === projectId) {
      const rest = found.filter((hit) => hit.id !== exact);
      found.splice(0, found.length, {
        kind: "issue",
        id: exact,
        title: issue.title,
        body: issue.description,
        at: issue.updated_at,
        project_id: issue.project_id,
        issue_id: exact,
        discussion_id: null,
        rank: 3,
      });
      found.push(...rest);
    }
  }

  const hits = found.slice(0, args.limit);
  const issues = await loadIssueRefs(
    db,
    hits.map((hit) => hit.issue_id),
  );
  const formal = await conclusions(db, hits);
  const projects = new Map(
    (await db.selectFrom("project").select(["id", "key"]).execute()).map((p) => [p.id, p.key]),
  );
  return hits.map((hit) => ({
    kind: hit.kind,
    id: hit.id,
    title: hit.title,
    excerpt: excerptOf(hit.body, args.query),
    projectKey: projects.get(hit.project_id ?? "") ?? null,
    issue: issues.find((issue) => issue.id === hit.issue_id) ?? null,
    answer: null,
    delivery: null,
    missing: [],
    ...formal.get(hit.id),
    discussionId: hit.discussion_id,
    at: hit.at,
  }));
}

export const searchReaders: Readers<keyof typeof searchQueries> = {
  search: ({ db }, args) => search(db, args),
};
