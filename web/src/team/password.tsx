import type { ComponentProps } from "react";
import { PASSWORD_MIN } from "../../../src/contract/password.ts";
import { tr } from "../lib/i18n.ts";

export const NewPassword = (rest: ComponentProps<"input">) => (
  <input
    name="password"
    type="password"
    required
    minLength={PASSWORD_MIN}
    autoComplete="new-password"
    aria-label={tr("新密码", "New password")}
    placeholder={tr(`新密码，至少 ${PASSWORD_MIN} 位`, `New password, ${PASSWORD_MIN}+ characters`)}
    {...rest}
  />
);
