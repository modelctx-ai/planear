import { Bot, Plus } from "lucide-react";
import { useState } from "react";
import type { AccessRequest } from "../../../src/contract/index.ts";
import { decideAccess, useAccess, useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar } from "../ui/bits.tsx";
import { textOf } from "../ui/dialog.tsx";
import { attempt } from "../ui/overlay.tsx";
import { Broken, Gate } from "./login.tsx";

const NEW = "";

/** 「Claude Code」写成 claude-code。写不出来时留给人填。 */
const handleOf = (client: string) =>
  client
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^[^a-z]+|-+$/g, "");

/** 客户端请求接入，由人选它用哪个 Agent 的身份。规则见 docs/design/agent-access.md。 */
export function Authorize() {
  const [request] = useState(
    () => Object.fromEntries(new URLSearchParams(location.search)) as unknown as AccessRequest,
  );
  const { data: access, error } = useAccess(request);
  const { data: members } = useRead("member.list", {});
  const [picked, pick] = useState<string>();
  const [done, setDone] = useState(false);
  if (error) return <Broken error={error} />;
  if (!access || !members) return null;

  const agents = members.filter(({ kind, disabled }) => kind === "agent" && !disabled);
  const handle = handleOf(access.client);
  const taken = members.some((member) => member.handle === handle);
  const member = picked ?? agents.find((agent) => agent.handle === handle)?.id ?? NEW;

  // 桌面应用自己的协议不会离开本页，因此留一句话。
  const leave = (redirect: string) => {
    setDone(true);
    location.assign(redirect);
  };
  if (done)
    return (
      <Gate
        title={tr("可以回到客户端了", "You can return to the client")}
        submit={tr("打开 Signal", "Open Signal")}
        onSubmit={async () => location.assign("/")}
      />
    );
  return (
    <Gate
      title={tr(`允许 ${access.client} 接入`, `Connect ${access.client}`)}
      submit={tr("允许", "Allow")}
      onSubmit={async (form) =>
        leave(
          await decideAccess(
            member === NEW
              ? {
                  request,
                  create: {
                    handle: textOf(form, "handle"),
                    name: access.client,
                  },
                }
              : { request, member },
          ),
        )
      }
      footer={
        <button
          type="button"
          className="quiet"
          onClick={() => void attempt(async () => leave(await decideAccess({ request })))}
        >
          {tr("拒绝", "Deny")}
        </button>
      }
    >
      <p className="who">
        {access.host
          ? tr(`授权交给 ${access.host}`, `Access goes to ${access.host}`)
          : tr("授权交给这台电脑上的程序", "Access goes to a program on this computer")}
      </p>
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
