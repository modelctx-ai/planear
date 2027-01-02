import type { Tool } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  type Caller,
  DOMAINS,
  domainOf,
  type OperationName,
  type QueryName,
  SignalError,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { outputOf } from "./brief.ts";
import {
  type Entry,
  entries,
  parse,
  sessionArgument,
  toolName,
  visibleTo,
  withoutSession,
} from "./entries.ts";
import { indexed, search } from "./search.ts";
import { filterGrammar, inputSchema, signatureOf, sketch } from "./signature.ts";

/**
 * 列给客户端的工具固定为四个：signal_find 查写法，另外三个执行。新增操作自动可查可用。
 * 读、写、删除分开，客户端才能分别设置哪些要先问用户。取舍见 docs/mcp-tools.md。
 */
const GATES = ["signal_read", "signal_write", "signal_delete"] as const;
export type Gate = (typeof GATES)[number];
export const isGate = (name: string): name is Gate => (GATES as readonly string[]).includes(name);

const gateOf = ({ write, annotations }: Entry): Gate => {
  if (!write) return "signal_read";
  return annotations.destructiveHint ? "signal_delete" : "signal_write";
};
/** 要求更严的入口也能做要求较宽的事，读完再写才能放在同一次调用里。 */
const allows = (gate: Gate, entry: Entry) => GATES.indexOf(gateOf(entry)) <= GATES.indexOf(gate);

export const FIND = "signal_find";
export const MAX_CALLS = 30;

const findInput = z.strictObject({
  query: z
    .string()
    .optional()
    .describe(
      tr(
        "操作名或对象名，多个用空格隔开，如 issue.list label；或用途，如「定时重复」",
        'Names of operations or objects separated by spaces, such as issue.list label. Or what you need, such as "repeat on a schedule"',
      ),
    ),
  ...sessionArgument,
});

const Step = z.strictObject({
  operation: z.string(),
  input: z.record(z.string(), z.unknown()).default({}),
  as: z
    .string()
    .regex(/^[A-Za-z_]\w*$/)
    .optional()
    .describe(
      tr(
        '给这一步起名。后面的 input 中写 "$名称.字段" 即取它的返回，如 "$a.issue.identifier"；取自列表时得到列表，如 "$b.items.identifier"',
        'Names this step. A later input can use its response as "$name.field", such as "$a.issue.identifier". On a list this gives a list, such as "$b.items.identifier"',
      ),
    ),
  select: z
    .array(z.string())
    .min(1)
    .optional()
    .describe(
      tr(
        '只返回这些字段，如 ["items.title","items.claim.session"]。["*"] 为全部字段',
        'Return only these fields, such as ["items.title","items.claim.session"]. ["*"] returns every field',
      ),
    ),
});
export type Step = z.infer<typeof Step>;

const gateInput = z.strictObject({
  calls: z.array(Step).min(1).max(MAX_CALLS),
  ...sessionArgument,
});

const visibleEntries = (caller: Caller) =>
  [...entries.values()].filter((entry) => visibleTo(caller, entry));

/** 某个入口的全部操作名，同一对象的写在一起，如 comment.{create,update}。 */
function namesFor(caller: Caller, gate: Gate): string {
  const names = visibleEntries(caller)
    .filter((entry) => gateOf(entry) === gate)
    .map(({ name }) => name.split(".") as [string, string?]);
  return [...Map.groupBy(names, ([object]) => object)]
    .map(([object, own]) => {
      const [first, ...rest] = own.map(([, action]) => action);
      if (!first) return object;
      return rest.length ? `${object}.{${[first, ...rest].join(",")}}` : `${object}.${first}`;
    })
    .join(" ");
}

/** 几乎每次会话都要用到的，把入参写进说明，省去一次查询。 */
const COMMON: Partial<Record<Gate, (OperationName | QueryName)[]>> = {
  signal_read: ["issue.get", "search", "question.get"],
  signal_write: [
    "issue.claim",
    "issue.claim_next",
    "progress.report",
    "comment.create",
    "question.ask",
    "delivery.submit",
    "claim.release",
    "issue.create",
  ],
};
const sketches = (gate: Gate) =>
  (COMMON[gate] ?? [])
    .map((name) => `${name}${sketch((entries.get(toolName(name)) as Entry).own)}`)
    .join(tr("；", "; "));

const GATE_TEXT: Record<Gate, string> = {
  signal_read: tr(
    `依次执行 1–${MAX_CALLS} 个查询，互不影响。要查几样就一次写齐，并用 select 只取要用的字段。results 与 calls 一一对应：空值省略，人、标签、状态写成 @名、组/标签、状态名，可直接用作入参。`,
    `Run 1–${MAX_CALLS} queries, independent of each other. Ask for everything you need in one call, and use select to get only the fields you will use. results matches calls one to one. Empty values are left out. People, labels and statuses are written as @handle, group/label and status name, which can be used as input.`,
  ),
  signal_write: tr(
    `依次执行 1–${MAX_CALLS} 个操作，可夹带查询。写操作出错即停，之前已完成的不撤回。有先后关系的也写在一次里，用 as 引用前面的返回。默认只返回回执。每个 input 都可另加 idempotencyKey、readUpTo。`,
    `Run 1–${MAX_CALLS} operations in order, queries included. Stops when a write fails, and keeps what was already done. Put dependent steps in one call too, using as to refer to earlier responses. Returns a short receipt by default. Every input also accepts idempotencyKey and readUpTo.`,
  ),
  signal_delete: tr(
    "执行删除，写法与 signal_write 相同，可夹带其他操作。",
    "Run deletions, written like signal_write. Other operations can be included.",
  ),
};

function gateTool(caller: Caller, gate: Gate): Tool {
  const common = sketches(gate);
  const known = common && `\n${tr("常用入参：", "Common inputs: ")}${common}`;
  const listing =
    gate === "signal_read"
      ? `${tr(
          "；issue.list{filter?,sort?,limit?}，按项目筛选时 filter 写 ",
          "; issue.list{filter?,sort?,limit?}, with this filter for one project: ",
        )}{"field":"project","op":"in","values":["WEB"]}`
      : "";
  return {
    name: gate,
    description: `${GATE_TEXT[gate]}\n${tr("操作：", "Operations: ")}${namesFor(caller, gate)}${known}${listing}`,
    inputSchema: inputSchema(gateInput) as Tool["inputSchema"],
    annotations: {
      readOnlyHint: gate === "signal_read",
      destructiveHint: gate === "signal_delete",
      openWorldHint: false,
    },
  };
}

function toolsFor(caller: Caller): Tool[] {
  const find: Tool = {
    name: FIND,
    description: tr(
      "查操作的入参写法和返回字段，可一次查多个。操作名见另外三个工具的说明，用之前没查过写法的先来这里查。",
      "Look up the input and response fields of operations, several at once. The other three tools list the operation names. Look an operation up here before using it for the first time.",
    ),
    inputSchema: inputSchema(findInput) as Tool["inputSchema"],
    annotations: { readOnlyHint: true, openWorldHint: false },
  };
  return [find, ...GATES.map((gate) => gateTool(caller, gate))];
}

const known = new Map<string, Tool[]>();
/** 只随人还是 Agent 而不同。 */
export function listTools(caller: Caller): Tool[] {
  const tools = known.get(caller.kind ?? "") ?? toolsFor(caller);
  known.set(caller.kind ?? "", tools);
  return tools.map((tool) => withoutSession(caller, tool));
}

/** 操作名写成 label.list 或 label_list 都认。 */
const entryOf = (name: string) => entries.get(toolName(name.trim()));

const line = ({ name, summary }: Entry) => `${name}${tr("：", ": ")}${summary}`;

const signatures = new Map<z.ZodObject, string>();
/** 首次用到时生成。localFiles 为假时，不介绍只在本机可用的参数。 */
function signature({ own, remote }: Entry, localFiles: boolean): string {
  const input = localFiles ? own : (remote ?? own);
  const text = signatures.get(input) ?? signatureOf(input);
  signatures.set(input, text);
  return text;
}

/** 若干操作的完整写法。筛选条件只附一次。写操作只返回回执，不另列字段。 */
export function usage(found: Entry[], localFiles: boolean): string {
  const signed = [...new Set(found)].map((entry) => [entry, signature(entry, localFiles)] as const);
  const blocks = signed.map(([entry, input]) =>
    [
      line(entry),
      `[${gateOf(entry)}] input: ${input}`,
      ...(entry.write ? [] : [outputOf(entry.name, entry.output)]),
    ].join("\n"),
  );
  if (signed.some(([, input]) => /\bFilter\b/.test(input))) blocks.push(filterGrammar());
  return blocks.join("\n\n");
}

function everything(visible: Entry[]): string {
  const byDomain = Map.groupBy(visible, ({ name }) => domainOf[name]);
  return [...byDomain]
    .map(([domain, own]) => `# ${DOMAINS[domain]}\n${own.map(line).join("\n")}`)
    .join("\n\n");
}

const index = [...entries.values()].map((entry) =>
  indexed(entry, [entry.name, entry.summary, signature(entry, true)]),
);
const FULL = 3;
const BRIEF = 8;
const COMPACT = 3000;

/** 全部由操作名、对象名组成时按名称查。对象给出它的全部操作，写法太长时只列名称。 */
function byName(visible: Entry[], query: string, localFiles: boolean): string | undefined {
  const exact: Entry[] = [];
  const rest: Entry[][] = [];
  for (const word of query.trim().split(/[\s,，、]+/)) {
    const entry = entryOf(word);
    if (entry && visible.includes(entry)) {
      exact.push(entry);
      continue;
    }
    const own = visible.filter(({ name }) => name.startsWith(`${word}.`));
    if (!own.length) return undefined;
    rest.push(own);
  }
  const all = [...exact, ...rest.flat()];
  const full = usage(all, localFiles);
  if (!rest.length || full.length <= COMPACT) return full;
  return [exact.length && usage(exact, localFiles), ...rest.map((own) => own.map(line).join("\n"))]
    .filter(Boolean)
    .join("\n\n");
}

/** 没有查到时正文以此开头。 */
export const NOTHING = tr("没有匹配的操作", "Nothing matches");

/** signal_find 的正文。给出操作名时返回其写法，否则按用途搜索。 */
export function find(caller: Caller, args: Record<string, unknown>, localFiles = false): string {
  const { query = "" } = parse(findInput, args) as { query?: string };
  const visible = visibleEntries(caller);
  if (!query.trim()) return everything(visible);

  const named = byName(visible, query, localFiles);
  if (named) return named;

  const found = search(index, query).filter((entry) => visible.includes(entry));
  if (!found.length) {
    const rest = tr("，以下是全部：", ". Here is every operation:");
    return `${NOTHING}${rest}\n\n${everything(visible)}`;
  }
  const others = found.slice(FULL, FULL + BRIEF);
  const more = tr(
    "其他可能相关的，用操作名再查写法：",
    "Also related. Look up the name for its input:",
  );
  return [
    usage(found.slice(0, FULL), localFiles),
    others.length && [more, ...others.map(line)].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** 有些模型会把对象写成 JSON 字符串。 */
function unwrap(input: unknown): unknown {
  if (typeof input !== "string") return input;
  try {
    return JSON.parse(input);
  } catch {
    return input;
  }
}

/** 取出各步。只有一步时，也接受把它的内容直接写在最外层。 */
export function stepsOf(args: Record<string, unknown>): Step[] {
  const { session, calls, ...single } = args;
  const given = unwrap(calls ?? [single]);
  const steps = Array.isArray(given)
    ? given.map((step) =>
        step && typeof step === "object" && "input" in step
          ? { ...step, input: unwrap(step.input) }
          : step,
      )
    : given;
  const extra = calls === undefined ? {} : single;
  return (parse(gateInput, { ...extra, session, calls: steps }) as z.infer<typeof gateInput>).calls;
}

/** 某个入口要执行的操作。没有这个操作，或不归这个入口时说明怎样改。 */
export function entryFor(caller: Caller, gate: Gate, operation: string): Entry {
  const entry = entryOf(operation);
  if (!entry) {
    const near = search(index, operation.replaceAll(/[._]/g, " "))
      .filter((one) => visibleTo(caller, one))
      .slice(0, 5)
      .map((one) => one.name);
    const hint = near.length
      ? tr(`。相近的有 ${near.join("、")}`, `. Similar names: ${near.join(", ")}`)
      : "";
    const message = tr(
      `没有操作 ${operation}${hint}。用 signal_find 查找`,
      `No operation named ${operation}${hint}. Look it up with signal_find`,
    );
    throw new SignalError("invalid_input", message);
  }
  if (!allows(gate, entry)) {
    const message = tr(
      `${entry.name} 要用 ${gateOf(entry)} 调用`,
      `Run ${entry.name} with ${gateOf(entry)}`,
    );
    throw new SignalError("invalid_input", message);
  }
  return entry;
}
