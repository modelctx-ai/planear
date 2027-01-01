import { z } from "zod";
import { Handle, text } from "./define.ts";

/** 客户端经浏览器接入时的入参，只经 HTTP 入口提交，说明见 docs/design/agent-access.md。 */

/** 客户端打开 /authorize 时带的参数，网页原样交回。字段名由 OAuth 规定。 */
export const AccessRequest = z.object({
  response_type: z.literal("code"),
  client_id: text,
  redirect_uri: text,
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().optional(),
  resource: z.string().optional(),
});
export type AccessRequest = z.output<typeof AccessRequest>;

/** 用已有的 Agent，或新建一个。两者都没有表示拒绝。 */
export const AccessDecision = z.object({
  request: AccessRequest,
  /** 成员 ID。 */
  member: text.optional(),
  create: z.object({ handle: Handle.max(32), name: text.max(64) }).optional(),
});
export type AccessDecision = z.input<typeof AccessDecision>;

/** 授权页上要给人看的内容。 */
export interface AccessPreview {
  client: string;
  /** 授权交给哪里，为空表示本机的程序。 */
  host: string | null;
}
