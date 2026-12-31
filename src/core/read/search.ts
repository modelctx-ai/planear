import { type RawBuilder, sql } from "kysely";
import type { QueryArgs, SearchHit, SearchKind, searchQueries } from "../../contract/index.ts";
import { SignalError } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import { containsWords } from "../filter/index.ts";
import { findIssue, findProject } from "../refs.ts";
import type { Readers } from "./context.ts";
import { loadIssueRefs } from "./issue-ref.ts";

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
  document: {
    from: sql`(select * from document where archived_at is null) d`,
    id: "d.id",
    title: "d.title",
    body: "d.body",
    at: "d.updated_at",
    projectId: "d.project_id",
  },
  discussion: {
    from: sql`discussion s`,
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
    from: sql`discussion_comment r join discussion s on s.id = r.discussion_id`,
    id: "r.id",
    title: "s.title",
    body: "r.body",
    at: "r.created_at",
    projectId: "s.project_id",
    discussionId: "s.id",
    titleIsContext: true,
  },
  project_update: {
    from: sql`project_update u join project p on p.id = u.project_id`,
    id: "u.id",
    title: "p.name",
    body: "u.body",
    at: "u.created_at",
    projectId: "u.project_id",
    titleIsContext: true,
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
  in_title: number;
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
  const where = source.titleIsContext
    ? containsWords(query, [source.body])
    : containsWords(query, [source.title, source.body, ...(source.also ?? [])]);
  const { rows } = await sql<Omit<Found, "kind">>`
    select ${sql.ref(source.id)} as id, ${sql.ref(source.title)} as title,
      ${sql.ref(source.body)} as body, ${sql.ref(source.at)} as at,
      ${sql.ref(source.projectId)} as project_id, ${column(source.issueId)} as issue_id,
      ${column(source.discussionId)} as discussion_id,
      ${source.titleIsContext ? sql`0` : sql`case when ${inTitle} then 1 else 0 end`} as in_title
    from ${source.from}
    where ${where} and ${projectId ? sql`${sql.ref(source.projectId)} = ${projectId}` : sql`1 = 1`}
    order by in_title desc, at desc, id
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

async function search(db: Db, args: QueryArgs<"search">): Promise<SearchHit[]> {
  const kinds = args.kinds ?? (Object.keys(SOURCES) as SearchKind[]);
  const projectId = args.project ? (await findProject(db, args.project)).id : null;
  const found: Found[] = [];
  for (const kind of kinds) {
    found.push(...(await findIn(db, kind, args.query, projectId, args.limit)));
  }
  found.sort((a, b) => b.in_title - a.in_title || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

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
        in_title: 1,
      });
      found.push(...rest);
    }
  }

  const hits = found.slice(0, args.limit);
  const issues = await loadIssueRefs(
    db,
    hits.map((hit) => hit.issue_id),
  );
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
    discussionId: hit.discussion_id,
    at: hit.at,
  }));
}

export const searchReaders: Readers<keyof typeof searchQueries> = {
  search: ({ db }, args) => search(db, args),
};
