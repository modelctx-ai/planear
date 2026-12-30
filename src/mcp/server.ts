import {
  type CallToolResult,
  McpServer,
  ProtocolError,
  ProtocolErrorCode,
  type ServerExtension,
} from "@modelcontextprotocol/server";
import { PlanearError, type PlanearService } from "../contract/index.ts";
import { type Caller, listTools, resolveActor, tools } from "./tools.ts";

export interface McpOptions {
  service: PlanearService;
  /** MCP 协议扩展，由进程入口传入，原样交给 SDK。 */
  extensions?: readonly ServerExtension[];
  /** 意外错误的去向，默认写到标准错误。stdio 的标准输出只能放协议消息。 */
  onerror?: (error: unknown) => void;
}

/** 开头 512 个字符须能独立说明主流程，部分客户端只显示这一段。 */
export const INSTRUCTIONS = `Planear 管理项目与 Issue。做一条 Issue 的顺序：
1. claim_mine 查看本会话已领取的任务；没有则用 issue_claim 领取指定编号，或 issue_claim_next 领取下一条。领取成功后再动手，响应已含所需上下文。
2. 用 progress_report 汇报现状。需要人拍板时用 question_ask，不要代答。
3. 完成后用 delivery_submit 提交说明和证据。不能继续时用 claim_release 写明交接说明。
写操作响应中的 notices.unseen 是人的新输入，先处理，再把响应的 position 作为下次的 readUpTo。
出错时返回 code、message、facts。claim_lost 表示领取已结束，停止工作。already_claimed、assigned_to_other、blocked 表示换一条，不要自动接管。human_required 表示停下等人，不要绕过。
新建前先用 issue_list 搜索，避免重复。做事时发现的新工作用 issue_create 记录，并填 discoveredFrom。`;

/** 每个 HTTP 请求或 stdio 连接一个实例。工具清单在模块加载时已生成。 */
export function createMcpServer(options: McpOptions, caller: Caller): McpServer {
  const { service, extensions, onerror = console.error } = options;
  const mcp = new McpServer(
    { name: "planear", title: "Planear", version: "0.1.0" },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...(extensions && { extensions }) },
  );

  mcp.server.setRequestHandler("tools/list", () => ({ tools: listTools(caller) }));
  mcp.server.setRequestHandler("tools/call", async (request, ctx): Promise<CallToolResult> => {
    const { name, arguments: args = {} } = request.params;
    const tool = tools.get(name);
    if (!tool) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `没有工具 ${name}`);
    try {
      const actor = resolveActor(caller, ctx.mcpReq._meta, args);
      const result = await tool.call(service, actor, args);
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: result,
      };
    } catch (error) {
      if (error instanceof PlanearError) {
        return { content: [{ type: "text", text: JSON.stringify(error) }], isError: true };
      }
      onerror(error);
      throw new ProtocolError(ProtocolErrorCode.InternalError, "服务内部错误");
    }
  });
  return mcp;
}
