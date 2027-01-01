import { Bot, Plus } from "lucide-react";
import { useState } from "react";
import type { AccessDecision, AccessRequest } from "../../../src/contract/index.ts";
import { decideAccess, useAccess, useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar } from "../ui/bits.tsx";
import { Segments } from "../ui/controls.tsx";
import { textOf } from "../ui/dialog.tsx";
import { attempt, copy } from "../ui/overlay.tsx";
import { Broken, Gate } from "./login.tsx";

const NEW = "";

/** 脚本登记的名称带机器名，如「Codex · p-mini」。身份跟着客户端走，不带机器名。 */
const clientOf = (name: string) => name.split(" · ", 1)[0] as string;

/** 「Claude Code」写成 claude-code。写不出来时留给人填。 */
const handleOf = (client: string) =>
  client
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^[^a-z]+|-+$/g, "");

/** 客户端打开的授权页，地址里带着它的参数。 */
export function Authorize() {
  const [request] = useState(
    () => Object.fromEntries(new URLSearchParams(location.search)) as unknown as AccessRequest,
  );
  return <Choose request={request} />;
}

/** 没有浏览器的机器显示一个代码，人在这里输入，或打开带着代码的网址。 */
export function Device() {
  const [code, setCode] = useState(() => new URLSearchParams(location.search).get("code") ?? "");
  const [request] = useState({ user_code: code });
  if (request.user_code) return <Choose request={request} />;
  return (
    <Gate
      title={tr("输入终端显示的代码", "Enter the code shown in the terminal")}
      submit={tr("继续", "Continue")}
      onSubmit={async () => location.assign(`/device?code=${encodeURIComponent(code)}`)}
    >
      <input
        required
        autoFocus
        className="code"
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        aria-label={tr("代码", "Code")}
        placeholder="XXXX-XXXX"
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
    </Gate>
  );
}

/** 由人选客户端用哪个 Agent 的身份。规则见 docs/design/agent-access.md。 */
function Choose({ request }: { request: AccessDecision["request"] }) {
  const { data: access, error } = useAccess(request);
  const { data: members } = useRead("member.list", {});
  const [picked, pick] = useState<string>();
  /** 客户端在别的机器上，浏览器连不到它，由人把返回的地址带过去。 */
  const [remote, setRemote] = useState(false);
  const [finished, finish] = useState<{ carry?: string }>();
  if (finished?.carry)
    return (
      <Gate
        title={tr("在那台机器上运行", "Run this on that machine")}
        submit={tr("复制", "Copy")}
        onSubmit={() => copy(finished.carry as string)}
      >
        <textarea
          readOnly
          rows={6}
          className="command"
          aria-label={tr("命令", "Command")}
          value={finished.carry}
          onFocus={(event) => event.currentTarget.select()}
        />
      </Gate>
    );
  if (finished)
    return (
      <Gate
        title={tr("可以回到客户端了", "You can return to the client")}
        submit={tr("打开 Signal", "Open Signal")}
        onSubmit={async () => location.assign("/")}
      />
    );
  if (error) return <Broken error={error} />;
  if (!access || !members) return null;

  const agents = members.filter(({ kind, disabled }) => kind === "agent" && !disabled);
  const name = clientOf(access.client);
  const handle = handleOf(name);
  const taken = members.some((member) => member.handle === handle);
  const member = picked ?? agents.find((agent) => agent.handle === handle)?.id ?? NEW;
  const local = !access.host && !access.code;

  const decide = async (choice: Omit<AccessDecision, "request">) => {
    const redirect = await decideAccess({ request, ...choice });
    // 地址由客户端给出，引号要编码，否则能混进别的命令。
    if (redirect && local && remote)
      return finish({ carry: `curl '${redirect.replaceAll("'", "%27")}'` });
    // 桌面应用自己的协议不会离开本页，因此留一句话。
    finish({});
    if (redirect) location.assign(redirect);
  };
  return (
    <Gate
      title={tr(`允许 ${access.client} 接入`, `Connect ${access.client}`)}
      submit={tr("允许", "Allow")}
      onSubmit={async (form) =>
        decide(member === NEW ? { create: { handle: textOf(form, "handle"), name } } : { member })
      }
      footer={
        <button type="button" className="quiet" onClick={() => void attempt(() => decide({}))}>
          {tr("拒绝", "Deny")}
        </button>
      }
    >
      {access.code ? (
        <p className="who">
          {tr("终端显示的代码须为", "The terminal must show")} <strong>{access.code}</strong>
        </p>
      ) : local ? (
        <Segments
          options={{
            here: [tr("客户端在这台电脑", "Client is on this computer"), null],
            remote: [tr("在别的机器", "On another machine"), null],
          }}
          value={remote ? "remote" : "here"}
          onChange={(place) => setRemote(place === "remote")}
        />
      ) : (
        <p className="who">{tr(`授权交给 ${access.host}`, `Access goes to ${access.host}`)}</p>
      )}
      <fieldset className="identities" aria-label={tr("身份", "Identity")}>
        {agents.map((agent) => (
          <label key={agent.id}>
            <input
              type="radio"
              name="member"
              checked={member === agent.id}
              onChange={() => pick(agent.id)}
            />
            <Avatar member={agent} />
            <span className="truncate">{agent.name}</span>
            {agent.name !== agent.handle && <span className="muted truncate">@{agent.handle}</span>}
          </label>
        ))}
        <label>
          <input type="radio" name="member" checked={member === NEW} onChange={() => pick(NEW)} />
          {agents.length ? <Plus /> : <Bot />}
          {tr("新建 Agent", "New agent")}
        </label>
      </fieldset>
      {member === NEW && (
        <input
          name="handle"
          required
          maxLength={32}
          pattern="[a-z][a-z0-9_\-]*"
          autoCapitalize="none"
          spellCheck={false}
          defaultValue={taken ? "" : handle}
          aria-label={tr("标识", "Handle")}
          placeholder={tr("标识，如 frontend", "Handle, e.g. frontend")}
        />
      )}
    </Gate>
  );
}
