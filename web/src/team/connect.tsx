import { useState } from "react";
import { tr } from "../lib/i18n.ts";
import { Segments } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { openDialog, toast } from "../ui/overlay.tsx";

const server = () => `${location.origin}/mcp`;

/** 不含令牌，运行后在浏览器里登录。 */
const bySignIn = () => ({
  "Claude Code": `claude mcp add --scope user --transport http signal ${server()}
claude mcp login signal`,
  Codex: `codex mcp add signal --url ${server()}`,
  [tr("服务器", "Server")]: `curl -fsSL ${location.origin}/connect.sh | sh`,
  [tr("网址", "URL")]: server(),
  [tr("指令", "Prompt")]: tr(
    `读 ${location.origin}/connect.md ，把 Signal 接入你自己。需要我登录时把网址给我。`,
    `Read ${location.origin}/connect.md and connect yourself to Signal. Give me the URL when I need to sign in.`,
  ),
});

const byToken = (token: string) => ({
  [tr("令牌", "Token")]: token,
  "Claude Code": `claude mcp add --scope user --transport http signal ${server()} \\
  --header "Authorization: Bearer ${token}"`,
  Codex: `export SIGNAL_TOKEN=${token}
codex mcp add signal --url ${server()} --bearer-token-env-var SIGNAL_TOKEN`,
});

function Connect({ token }: { token: string | null }) {
  const ways: Record<string, string> = token ? byToken(token) : bySignIn();
  const [way, setWay] = useState(Object.keys(ways)[0] as string);
  const text = ways[way] as string;
  return (
    <Dialog
      title={
        token
          ? tr("令牌只显示这一次", "This token is shown only once")
          : tr("接入 Agent", "Connect an agent")
      }
      submit={tr("复制", "Copy")}
      onSubmit={async () => {
        // 复制失败时对话框留着，可以手动选取。
        await navigator.clipboard.writeText(text);
        toast(tr("已复制", "Copied"));
        // 接入往往不止一种客户端；令牌只此一次，也不急着关。
        return false;
      }}
    >
      <Segments
        options={Object.fromEntries(Object.keys(ways).map((name) => [name, [name, null]]))}
        value={way}
        onChange={setWay}
      />
      <textarea
        readOnly
        rows={4}
        className="command"
        aria-label={way}
        value={text}
        onFocus={(event) => event.currentTarget.select()}
      />
    </Dialog>
  );
}

/** 接入命令。给出刚签发的令牌时，命令里带上它。 */
export const connectAgent = (token: string | null = null) => openDialog(<Connect token={token} />);
