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
import { prepare, refusal, runBatch } from "./batch.ts";
import { entries, resolveActor } from "./entries.ts";
import { fileResult } from "./files.ts";
import { registerResources } from "./resources.ts";
import { FIND, find, isGate, listTools, stepsOf } from "./tools.ts";
import { isWaitable, toolResult, WAITABLE, waitId } from "./waits.ts";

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

/**
 * 开头 512 个字符须能独立说明主流程，部分客户端只显示这一段。
 * Claude Code 会截掉 2048 字符以后的部分，工具说明也一样，两种语言都不能超过。
 */
export const INSTRUCTIONS = tr(
  `Signal 管理项目与 Issue：领取任务、汇报、提问、交付、验收，以及建项目和拆任务。操作名如 issue.claim，用 signal_read、signal_write 执行，写法用 signal_find 查。做一条 Issue 的顺序：
1. claim.mine 查看本会话已领取的任务；没有则用 issue.claim 领取指定编号，或 issue.claim_next 领取下一条。领取成功后再动手，响应已含任务和项目说明。
2. 用 progress.report 汇报现状。需要人拍板时用 question.ask，不要代答；没有别的可做时用 question.get 并设 wait 等答复。
3. 完成后用 delivery.submit 提交说明和证据，dependents.awaits 列出的字段填进 result。不能继续时用 claim.release 写明交接说明。
省上下文：要做几件事就放进一次调用，用 select 只取要用的字段，统计用 issue.groups。
notices.unseen 是人的新输入，先处理，再把响应的 position 作为下次的 readUpTo。unread 是收件箱未读数，大于 0 时用 inbox.list 查看指派、提及、回复和提问，处理后用 inbox.mark_read 标已读。
出错时返回 code、message、facts。claim_lost 表示领取已结束，停止工作。already_claimed、assigned_to_other、blocked 表示换一条，不要自动接管。human_required 表示停下等人，不要绕过。
正文里引用外部的 Issue、PR、文档时写成 [标题](网址)，标题用你在那个平台读到的，Issue 和 PR 前面带上编号；读不到就只写网址。
新建前先用 search 搜索，避免重复。做事时发现的新工作用 issue.create 记录，并填 discoveredFrom。
完整做法见 Skills：work 领取到交付、plan 拆分任务、review 验收，也可读取资源 skill://work/SKILL.md 等。issue://WEB-42、project://WEB、view://<ID>、document://<ID> 可直接读取。`,
  `Signal manages projects and issues: claiming, reporting, asking, delivering, reviewing and planning work. Operations such as issue.claim run through signal_read and signal_write. Look up their input with signal_find. To work on an issue:
1. claim.mine shows what this session holds. If nothing, use issue.claim, or issue.claim_next for the next one. Start only after the claim succeeds. The response includes the issue and its project.
2. Report with progress.report. When a human has to decide, use question.ask and do not answer for them. With nothing else to do, call question.get with wait.
3. Finish with delivery.submit: a note, evidence, and in result the fields listed in dependents.awaits. If you cannot continue, use claim.release with a handoff note.
Save context: put several steps in one call, use select to get only the fields you need, and count with issue.groups.
notices.unseen is new input from humans. Handle it first, then pass the response's position as the next readUpTo. When unread is above 0, read inbox.list, and use inbox.mark_read once handled.
Errors return code, message and facts. claim_lost: stop working. already_claimed, assigned_to_other, blocked: pick another issue, do not take over on your own. human_required: stop and wait for a human.
Refer to external issues, pull requests and documents as [title](URL), with the title you read there, starting with the number for issues and pull requests. If you cannot read it, write the bare URL.
Use search before creating anything. Record new work you discover with issue.create and fill in discoveredFrom.
Skills give the full procedures: work, plan, review. They are also resources such as skill://work/SKILL.md. issue://WEB-42, project://WEB, view://<ID> and document://<ID> can be read directly.`,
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
    const batch = isGate(name);
    try {
      if (name === FIND)
        return { content: [{ type: "text", text: find(caller, given, localFiles) }] };
      const steps = batch ? prepare(caller, name, stepsOf(given)) : [];
      // 以前各操作单独成为工具时的名称仍可调用，返回也和当时一样。
      const entry = batch ? steps[0]?.entry : entries.get(name);
      const args = batch ? (steps[0]?.input ?? {}) : given;
      if (!entry) {
        const message = tr(`没有工具 ${name}`, `No tool named ${name}`);
        throw new ProtocolError(ProtocolErrorCode.InvalidParams, message);
      }
      const actor = resolveActor(caller, ctx.mcpReq._meta, given);
      if (waits && args.wait === true && isWaitable(entry.name) && declaresTasksExtension(ctx)) {
        const { data } = await entry.call(service, actor, args, { localFiles });
        const { id, state } = data as { id: string; state: string };
        if (state === WAITABLE[entry.name].pending) {
          return waits.create(ctx, { context: { taskId: waitId(entry.name, id, batch) } });
        }
      }
      if (batch) return await runBatch(service, actor, steps, { localFiles, onerror });
      const result = await entry.call(service, actor, args, { localFiles });
      return entry.name === "file.get" ? fileResult(result) : toolResult(result);
    } catch (error) {
      if (error instanceof SignalError) return refusal(error, localFiles);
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
