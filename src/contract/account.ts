import { z } from "zod";
import { Handle, text } from "./define.ts";
import { tr } from "./locale.ts";
import { PASSWORD_MIN } from "./password.ts";

/** 注册、登录与密码的入参，只经 HTTP 入口提交，说明见 docs/design/accounts.md。 */

const PASSWORD_MAX = 200;
const lengthError = () =>
  tr(
    `密码须为 ${PASSWORD_MIN}–${PASSWORD_MAX} 个字符`,
    `A password must be ${PASSWORD_MIN}–${PASSWORD_MAX} characters`,
  );
const NewPassword = z
  .string()
  .min(PASSWORD_MIN, { error: lengthError })
  .max(PASSWORD_MAX, { error: lengthError });

export const LinkToken = z.object({ token: text });

export const PasswordLogin = z.object({
  handle: text.transform((handle) => handle.replace(/^@/, "").toLowerCase()),
  password: z.string().max(PASSWORD_MAX, { error: lengthError }),
});
export type PasswordLogin = z.output<typeof PasswordLogin>;

export const Registration = LinkToken.extend({
  handle: Handle.max(32),
  name: text.max(64),
  password: NewPassword,
});
export type Registration = z.output<typeof Registration>;

export const PasswordReset = LinkToken.extend({ password: NewPassword });
export type PasswordReset = z.output<typeof PasswordReset>;

export const PasswordChange = z.object({
  /** 已有密码时须给出。 */
  current: z.string().max(PASSWORD_MAX, { error: lengthError }).default(""),
  password: NewPassword,
});
export type PasswordChange = z.output<typeof PasswordChange>;

/** 打开邀请链接时看到的内容。 */
export interface InvitePreview {
  workspace: string;
  teams: { key: string; name: string }[];
}
