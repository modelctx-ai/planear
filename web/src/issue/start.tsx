import { Bot, Clipboard } from "lucide-react";
import { tr } from "../lib/i18n.ts";
import { type Anchor, copy, type Menu, type MenuItem, showMenu } from "../ui/overlay.tsx";
import { listOf, type Targets } from "./change.ts";

type Form = "claude" | "text";
const FORM = "signal.prompt";

/** 直接复制上次用的那种，第一次先选。 */
export function copyPrompt(issues: Targets, anchor?: Anchor, done?: () => void) {
  const menu = startMenu(issues, done);
  const items = menu.items as MenuItem[];
  const used = items.find(({ key }) => key === localStorage.getItem(FORM));
  if (used) used.run?.();
  else void showMenu(menu, anchor);
}

/** 平台不启动 Agent，由人把指令粘贴到自己的客户端。 */
export function startMenu(issues: Targets, done?: () => void): Menu {
  const all = listOf(issues).map((issue) => issue.identifier);
  const command = all.map((id) => `/signal:work ${id}`).join("\n");
  const names = all.join(tr("、", ", "));
  const generic =
    all.length > 1
      ? tr(
          `在 Signal 依次领取并完成 ${names}。每条先读取任务详情和依赖，领取成功后再动手。
需要我拍板时在任务里提问。完成一条就提交交付，附上证据，再做下一条。`,
          `Claim and complete ${names} in Signal, one at a time. Read each issue and its dependencies first, and start only after the claim succeeds.
If you need a decision from me, ask a question on the issue. Submit a delivery with evidence for each one before starting the next.`,
        )
      : tr(
          `在 Signal 领取 ${names} 并完成它。先读取任务详情和依赖，领取成功后再动手。
需要我拍板时在任务里提问。完成后提交交付，附上证据。`,
          `Claim ${names} in Signal and complete it. Read the issue and its dependencies first, and start only after the claim succeeds.
If you need a decision from me, ask a question on the issue. When you are done, submit a delivery with evidence.`,
        );
  const use = (form: Form, text: string) => () => {
    localStorage.setItem(FORM, form);
    void copy(text, done ? null : undefined).then((copied) => copied && done?.());
  };
  return {
    placeholder: tr("复制开工指令", "Copy prompt"),
    items: [
      {
        key: "claude",
        label: `/signal:work ${all[0]}`,
        icon: <Bot />,
        hint: "Claude Code",
        run: use("claude", command),
      },
      {
        key: "text",
        label: tr("文字指令", "Plain text"),
        icon: <Clipboard />,
        run: use("text", generic),
      },
    ],
  };
}
