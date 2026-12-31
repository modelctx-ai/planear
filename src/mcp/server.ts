import {
  type CallToolResult,
  McpServer,
  ProtocolError,
  ProtocolErrorCode,
  type ServerExtension,
} from "@modelcontextprotocol/server";
import {
  declaresTasksExtension,
  type TasksExtension,
} from "@modelcontextprotocol/server/ext/tasks";
import type { Caller } from "../contract/index.ts";
import { SignalError, type SignalService } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { type Entry, resolveActor } from "./entries.ts";
import { fileResult } from "./files.ts";
import { registerResources } from "./resources.ts";
import { FIND, find, listTools, resolveCall, usage } from "./tools.ts";
import { isWaitable, toolResult, WAITABLE } from "./waits.ts";

export interface McpOptions {
  service: SignalService;
  /** MCP 协议扩展，由进程入口传入，原样交给 SDK。 */
  extensions?: readonly ServerExtension[];
  /** createWaits 的返回值。没有时 wait 立即返回当前状态。 */
  waits?: TasksExtension;
  /** 允许按本机路径上传文件。只有与调用者在同一台机器上的 stdio 进程可以开启。 */
  localFiles?: boolean;
  /** 意外错误的去向，默认写到标准错误。stdio 的标准输出只能放协议消息。 */
  onerror?: (error: unknown) => void;
}

/** 开头 512 个字符须能独立说明主流程，部分客户端只显示这一段。 */
export const INSTRUCTIONS = tr(
  `Signal 管理项目与 Issue：领取任务、汇报、提问、交付、验收，以及建项目和拆任务。做一条 Issue 的顺序：
1. claim_mine 查看本会话已领取的任务；没有则用 issue_claim 领取指定编号，或 issue_claim_next 领取下一条。领取成功后再动手，响应已含任务和项目说明。
2. 用 progress_report 汇报现状。需要人拍板时用 question_ask，不要代答；没有别的可做时用 question_get 并设 wait 等答复。
3. 完成后用 delivery_submit 提交说明和证据，dependents.awaits 列出的字段填进 result。不能继续时用 claim_release 写明交接说明。
写操作响应中的 notices.unseen 是人的新输入，先处理，再把响应的 position 作为下次的 readUpTo。查询没有 notices，有未读输入时 position 会停在它之前。每个响应的 unread 是收件箱未读数，大于 0 时用 inbox_list 查看指派、提及、回复和提问，处理后用 inbox_mark_read 标已读。
出错时返回 code、message、facts。claim_lost 表示领取已结束，停止工作。already_claimed、assigned_to_other、blocked 表示换一条，不要自动接管。human_required 表示停下等人，不要绕过。
正文里引用外部的 Issue、PR、文档时写成 [标题](网址)，标题用你在那个平台读到的，Issue 和 PR 前面带上编号；私有内容 Signal 自己查不到；读不到就只写网址。
新建前先用 search 搜索，避免重复。做事时发现的新工作用 issue_create 记录，并填 discoveredFrom。
工具清单只含常用操作。其他功能都用 signal_find 查到写法，再用 signal_read、signal_write 或 signal_delete 调用，如重复任务、模板、周期、标签、视图、文档、附件、提醒、归档和删除。带点的名称（如 label.list）是经这几个工具调用的操作。
完整做法见 Skills：work 领取到交付、plan 拆分任务、review 验收，也可读取资源 skill://work/SKILL.md 等。issue://WEB-42、project://WEB、view://<ID>、document://<ID> 可直接读取。`,
  `Signal manages projects and issues: claiming work, reporting, asking questions, delivering and reviewing, as well as creating projects and breaking work down. How to work on an issue:
1. Call claim_mine to see what this session has already claimed. If nothing, claim a given issue with issue_claim, or the next one with issue_claim_next. Start only after the claim succeeds. The response already includes the issue and its project description.
2. Report progress with progress_report. When a human has to decide, use question_ask and do not answer for them. If there is nothing else to do, call question_get with wait to wait for the answer.
3. When done, submit a note and evidence with delivery_submit, and fill in result with the fields listed in dependents.awaits. If you cannot continue, use claim_release and leave a handoff note.
notices.unseen in write responses is new input from humans. Handle it first, then pass the response's position as the next readUpTo. Queries have no notices. When there is unread input, position stops before it. unread in every response is the number of unread inbox items. When it is above 0, use inbox_list to see assignments, mentions, replies and questions, and mark them with inbox_mark_read once handled.
Errors return code, message and facts. claim_lost means the claim has ended: stop working. already_claimed, assigned_to_other and blocked mean pick another issue: do not take over on your own. human_required means stop and wait for a human: do not work around it.
When text refers to an external issue, pull request or document, write [title](URL) with the title you read on that platform, starting with the number for issues and pull requests, since Signal cannot look up private content. If you cannot read it, write the bare URL.
Search with search before creating anything, to avoid duplicates. Record new work you discover along the way with issue_create, and fill in discoveredFrom.
The tool list holds only common operations. For everything else, such as recurring issues, templates, cycles, labels, views, documents, attachments, reminders, archiving and deleting, look up the input with signal_find, then run it with signal_read, signal_write or signal_delete. Names with a dot, such as label.list, are operations run through these tools.
See the Skills for the full procedures: work from claim to delivery, plan to break work down, review to check deliveries. They can also be read as resources such as skill://work/SKILL.md. issue://WEB-42, project://WEB, view://<ID> and document://<ID> can be read directly.`,
);

const LIST_TTL_MS = 300_000;

/** 每个 HTTP 请求或 stdio 连接一个实例。工具清单在模块加载时已生成。 */
export function createMcpServer(options: McpOptions, caller: Caller): McpServer {
  const { service, waits, localFiles = false, onerror = console.error } = options;
  const extensions = [...(options.extensions ?? []), ...(waits ? [waits] : [])];
  const mcp = new McpServer(
    { name: "signal", title: "Signal", version: "0.1.0" },
    {
      capabilities: { tools: {} },
      instructions: INSTRUCTIONS,
      extensions,
      // 清单随身份变化，不能进共享缓存。
      cacheHints: {
        "tools/list": { ttlMs: LIST_TTL_MS, cacheScope: "private" },
        "server/discover": { ttlMs: LIST_TTL_MS, cacheScope: "private" },
      },
    },
  );

  mcp.server.setRequestHandler("tools/list", () => ({ tools: listTools(caller) }));
  mcp.server.setRequestHandler("tools/call", async (request, ctx): Promise<CallToolResult> => {
    const { name, arguments: given = {} } = request.params;
    let unlisted: Entry | undefined;
    try {
      if (name === FIND)
        return { content: [{ type: "text", text: find(caller, given, localFiles) }] };
      const call = resolveCall(caller, name, given);
      if (!call) {
        throw new ProtocolError(
          ProtocolErrorCode.InvalidParams,
          tr(`没有工具 ${name}`, `No tool named ${name}`),
        );
      }
      const { entry, args } = call;
      if (!call.listed) unlisted = entry;
      const actor = resolveActor(caller, ctx.mcpReq._meta, args);
      const result = await entry.call(service, actor, args, { localFiles });
      if (waits && args.wait === true && isWaitable(entry.name) && declaresTasksExtension(ctx)) {
        const { id, state } = result.data as { id: string; state: string };
        if (state === WAITABLE[entry.name].pending) {
          return waits.create(ctx, { context: { taskId: `${entry.name}:${id}` } });
        }
      }
      return entry.name === "file.get" ? fileResult(result) : toolResult(result);
    } catch (error) {
      if (error instanceof SignalError) {
        const content = [{ type: "text" as const, text: JSON.stringify(error) }];
        // 模型没见过这个操作的定义，附上写法即可改正，不必再查一次。
        if (unlisted && error.code === "invalid_input") {
          content.push({ type: "text", text: usage([unlisted], localFiles) });
        }
        return { content, isError: true };
      }
      if (error instanceof ProtocolError) throw error;
      onerror(error);
      throw new ProtocolError(
        ProtocolErrorCode.InternalError,
        tr("服务内部错误", "Internal server error"),
      );
    }
  });
  registerResources(mcp, service, caller);
  return mcp;
}
