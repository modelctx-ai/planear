import type { Filter, Issue } from "../../../src/contract/index.ts";
import { read, readCached } from "./api.ts";
import { isEnded } from "./phase.ts";

const list = async (filter: Filter, limit = 20) =>
  (await read("issue.list", { filter, sort: [{ field: "identifier", direction: "desc" }], limit }))
    .items;
const text = (value: string): Filter => ({ field: "text", op: "matches", value });
const unique = (issues: Issue[]) => [...new Map(issues.map((i) => [i.id, i])).values()];

/** 按编号的写法找：项目短码、数字、API-7 或 api7。不是这些写法时为空。 */
export async function issuesNumbered(query: string): Promise<Issue[]> {
  const words = query.trim().toUpperCase();
  const projects = await readCached("project.list", {});
  const own = projects.find(({ key }) => key === words);
  if (own) {
    const found = await list({ field: "project", op: "in", values: [own.id] });
    return found.toSorted((a, b) => Number(isEnded(a.phase)) - Number(isEnded(b.phase)));
  }
  const [, key, number] = /^(?:([A-Z][A-Z0-9]*?)-?)?(\d{1,9})$/.exec(words) ?? [];
  if (!number) return [];
  const homes = key ? projects.filter((project) => project.key === key) : projects;
  const exact = await Promise.all(homes.map((p) => list(text(`${p.key}-${number}`), 1)));
  const [home] = homes;
  if (!key || !home) return exact.flat();
  const all = await list({ field: "project", op: "in", values: [home.id] }, 200);
  return unique([
    ...exact.flat(),
    ...all.filter((issue) => issue.identifier.startsWith(`${key}-${number}`)),
  ]);
}

/** 编号对上的在最前，再是标题含有的，最后是正文含有的。 */
export async function findIssues(query: string): Promise<Issue[]> {
  const [numbered, containing] = await Promise.all([issuesNumbered(query), list(text(query))]);
  const words = query.toLowerCase().split(/\s+/);
  const titled = ({ title }: Issue) => words.every((word) => title.toLowerCase().includes(word));
  return unique([
    ...numbered,
    ...containing.filter(titled),
    ...containing.filter((issue) => !titled(issue)),
  ]);
}
