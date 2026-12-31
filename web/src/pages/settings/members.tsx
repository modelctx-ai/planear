import { Plus } from "lucide-react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { MemberKind } from "../../../../src/contract/index.ts";
import { useRead, write } from "../../lib/api.ts";
import { tr } from "../../lib/i18n.ts";
import { memberPath } from "../../lib/paths.ts";
import { Avatar, Time } from "../../ui/bits.tsx";
import { AddLine, Inline } from "../../ui/controls.tsx";
import { Dialog, textOf } from "../../ui/dialog.tsx";
import { attempt, openDialog, toast } from "../../ui/overlay.tsx";
import { Failed, Page } from "../../ui/page.tsx";

/** 令牌只在签发时返回一次。 */
const showToken = (token: string | null) =>
  token &&
  openDialog(
    <Dialog
      title={tr("令牌只显示这一次", "This token is shown only once")}
      submit={tr("复制", "Copy")}
      onSubmit={async () => {
        // 复制失败时对话框留着，可以手动选取。
        await navigator.clipboard.writeText(token);
        toast(tr("已复制", "Copied"));
      }}
    >
      <input readOnly className="token" aria-label={tr("新令牌", "New token")} value={token} />
    </Dialog>,
  );

const createMember = () =>
  openDialog(
    <Dialog
      title={tr("新建成员", "New member")}
      submit={tr("新建", "Create")}
      onSubmit={async (form) => {
        const name = textOf(form, "name");
        const { member, token } = await write("member.create", {
          handle: textOf(form, "handle"),
          kind: textOf(form, "kind") as MemberKind,
          scope: textOf(form, "scope"),
          ...(name && { name }),
        });
        navigate(memberPath(member.handle));
        // 等这个对话框关闭后再打开，否则会被一起关掉。
        setTimeout(() => showToken(token));
      }}
    >
      <div className="pair">
        <input
          name="handle"
          required
          data-focus
          pattern="[a-z][a-z0-9_\-]*"
          aria-label={tr("标识", "Handle")}
          placeholder={tr("标识，如 frontend", "Handle, e.g. frontend")}
        />
        <input name="name" aria-label={tr("名称", "Name")} placeholder={tr("名称", "Name")} />
      </div>
      <input
        name="scope"
        aria-label={tr("工作范围", "Scope")}
        placeholder={tr("工作范围", "Scope")}
      />
      <div className="properties-row">
        <select name="kind" aria-label={tr("类型", "Type")}>
          <option value="agent">Agent</option>
          <option value="human">{tr("人", "Human")}</option>
        </select>
      </div>
    </Dialog>,
  );

export function MemberSettings() {
  const { data: members, error } = useRead("member.list", {});
  return (
    <Page
      title={tr("成员", "Members")}
      actions={
        <button type="button" className="quiet" onClick={createMember}>
          <Plus /> {tr("新建成员", "New member")}
        </button>
      }
    >
      <Failed error={error} />
      <div className="card">
        {members
          ?.toSorted((a, b) => Number(a.disabled) - Number(b.disabled))
          .map((member) => (
            <Link
              key={member.id}
              href={memberPath(member.handle)}
              className={member.disabled ? "line disabled" : "line"}
            >
              <Avatar member={member} />
              <span>{member.name}</span>
              <span className="muted">@{member.handle}</span>
              <span className="muted grow truncate">{member.scope}</span>
            </Link>
          ))}
      </div>
    </Page>
  );
}

export function MemberPage({ handle }: { handle: string }) {
  const { data: members, error } = useRead("member.list", {});
  const { data: me } = useRead("member.me", {});
  const member = members?.find((m) => m.handle === handle);
  const { data: credentials = [] } = useRead(
    "credential.list",
    { member: member?.id ?? "" },
    member !== undefined,
  );
  if (!member) return <Failed error={error} />;
  const update = (change: { name?: string; scope?: string; disabled?: boolean }) =>
    write("member.update", { member: member.id, ...change });
  const active = credentials.filter((c) => !c.revokedAt);
  return (
    <Page
      title={member.name}
      parent={{ href: "/settings/members", name: tr("成员", "Members") }}
      actions={
        <>
          <button
            type="button"
            className="quiet"
            onClick={() => navigate(`/member/${member.handle}`)}
          >
            {tr("活动", "Activity")}
          </button>
          {member.id !== me?.id && (
            <button
              type="button"
              className="quiet"
              onClick={() => void attempt(() => update({ disabled: !member.disabled }))}
            >
              {member.disabled ? tr("启用", "Enable") : tr("停用", "Disable")}
            </button>
          )}
        </>
      }
    >
      <div className="card">
        <div className="setting">
          <span className="grow">{tr("名称", "Name")}</span>
          <Inline
            label={tr("名称", "Name")}
            value={member.name}
            required
            save={(name) => update({ name })}
          />
        </div>
        <div className="setting">
          <span className="grow">{tr("工作范围", "Scope")}</span>
          <Inline
            label={tr("工作范围", "Scope")}
            value={member.scope}
            save={(scope) => update({ scope })}
          />
        </div>
      </div>
      <h2>{tr("令牌", "Tokens")}</h2>
      <div className="card">
        {active.map((credential) => (
          <div key={credential.id} className="line">
            <span className="grow truncate">{credential.name || tr("未命名", "Untitled")}</span>
            <span className="muted">
              <Time at={credential.createdAt} />
            </span>
            <button
              type="button"
              className="quiet"
              onClick={() =>
                void attempt(() => write("credential.revoke", { credential: credential.id }))
              }
            >
              {tr("撤销", "Revoke")}
            </button>
          </div>
        ))}
        {!member.disabled && (
          <AddLine
            label={tr("新令牌的用途", "Purpose of new token")}
            add={async (name) =>
              showToken((await write("credential.create", { member: member.id, name })).token)
            }
          />
        )}
      </div>
    </Page>
  );
}
