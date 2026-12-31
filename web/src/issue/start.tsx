import { Bot, Clipboard } from "lucide-react";
import { tr } from "../lib/i18n.ts";
import { type Anchor, copy, openMenu } from "../ui/overlay.tsx";
import type { Target } from "./change.ts";

/** 平台不启动 Agent，由人把指令粘贴到自己的客户端。 */
export function openStartMenu(issue: Target, anchor?: Anchor) {
  const generic = tr(
    `在 Signal 领取 ${issue.identifier} 并完成它。先读取任务详情和依赖，领取成功后再动手。
需要我拍板时在任务里提问。完成后提交交付，附上证据。`,
    `Claim ${issue.identifier} in Signal and complete it. Read the issue and its dependencies first, and start only after the claim succeeds.
If you need a decision from me, ask a question on the issue. When you are done, submit a delivery with evidence.`,
  );
  openMenu({
    anchor,
    placeholder: tr("复制开工指令", "Copy prompt"),
    items: [
      {
        key: "claude",
        label: `/signal:work ${issue.identifier}`,
        icon: <Bot />,
        hint: "Claude Code",
        run: () => void copy(`/signal:work ${issue.identifier}`),
      },
      {
        key: "text",
        label: tr("文字指令", "Plain text"),
        icon: <Clipboard />,
        run: () => void copy(generic),
      },
    ],
  });
}
