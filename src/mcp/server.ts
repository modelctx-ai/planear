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
import { SignalError, type SignalService } from "../contract/index.ts";
import { fileResult } from "./files.ts";
import { registerResources } from "./resources.ts";
import { type Caller, listTools, resolveActor, tools } from "./tools.ts";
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
export const INSTRUCTIONS = `Signal 管理项目与 Issue：领取任务、汇报、提问、交付、验收，以及建项目和拆任务。做一条 Issue 的顺序：
1. claim_mine 查看本会话已领取的任务；没有则用 issue_claim 领取指定编号，或 issue_claim_next 领取下一条。领取成功后再动手，响应已含任务和项目说明。
2. 用 progress_report 汇报现状。需要人拍板时用 question_ask，不要代答；没有别的可做时用 question_get 并设 wait 等答复。
3. 完成后用 delivery_submit 提交说明和证据，dependents.awaits 列出的字段填进 result。不能继续时用 claim_release 写明交接说明。
写操作响应中的 notices.unseen 是人的新输入，先处理，再把响应的 position 作为下次的 readUpTo。查询没有 notices，有未读输入时 position 会停在它之前。每个响应的 unread 是收件箱未读数，大于 0 时用 inbox_list 查看指派、提及、回复和提问，处理后用 inbox_mark_read 标已读。
出错时返回 code、message、facts。claim_lost 表示领取已结束，停止工作。already_claimed、assigned_to_other、blocked 表示换一条，不要自动接管。human_required 表示停下等人，不要绕过。
新建前先用 search 搜索，避免重复。做事时发现的新工作用 issue_create 记录，并填 discoveredFrom。
工具按用途分域，说明以域名开头，按需搜索：执行（领取、汇报、提问、交付）、规划（项目、Issue、依赖）、把关（验收）、归类（标签、状态、视图）、交流（评论、讨论、收件箱）、观察（总览、历史、事件）。
完整做法见 Skills：work 领取到交付、plan 拆分任务、review 验收，也可读取资源 skill://work/SKILL.md 等。issue://WEB-42、project://WEB、view://<ID>、document://<ID> 可直接读取。`;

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
    const { name, arguments: args = {} } = request.params;
    const tool = tools.get(name);
    if (!tool) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `没有工具 ${name}`);
    try {
      const actor = resolveActor(caller, ctx.mcpReq._meta, args);
      const result = await tool.call(service, actor, args, { localFiles });
      if (waits && args.wait === true && isWaitable(tool.name) && declaresTasksExtension(ctx)) {
        const { id, state } = result.data as { id: string; state: string };
        if (state === WAITABLE[tool.name].pending) {
          return waits.create(ctx, { context: { taskId: `${tool.name}:${id}` } });
        }
      }
      return tool.name === "file.get" ? fileResult(result) : toolResult(result);
    } catch (error) {
      if (error instanceof SignalError) {
        return { content: [{ type: "text", text: JSON.stringify(error) }], isError: true };
      }
      onerror(error);
      throw new ProtocolError(ProtocolErrorCode.InternalError, "服务内部错误");
    }
  });
  registerResources(mcp, service, caller);
  return mcp;
}
