import { Plug, Plus, UserPlus } from "lucide-react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Credential, Member, OperationInput } from "../../../../src/contract/index.ts";
import { useRead, write } from "../../lib/api.ts";
import { shortDate } from "../../lib/date.ts";
import { list, tr } from "../../lib/i18n.ts";
import { memberPath } from "../../lib/paths.ts";
import { connectAgent } from "../../team/connect.tsx";
import { editPassword, invitePeople, offerReset, showSecret } from "../../team/invite.tsx";
import { Avatar, Time } from "../../ui/bits.tsx";
import { AddLine, Inline, Switch } from "../../ui/controls.tsx";
import { Dialog, textOf } from "../../ui/dialog.tsx";
import { attempt, openDialog } from "../../ui/overlay.tsx";
import { Failed, Page } from "../../ui/page.tsx";

const showToken = ({ kind }: Member, token: string | null) =>
  kind === "agent"
    ? connectAgent(token)
    : showSecret(
        tr("令牌只显示这一次", "This token is shown only once"),
        tr("新令牌", "New token"),
        token,
      );

const createAgent = () =>
  openDialog(
    <Dialog
      title={tr("新建 Agent", "New agent")}
      submit={tr("新建", "Create")}
      onSubmit={async (form) => {
        const name = textOf(form, "name");
        const { member, token } = await write("member.create", {
          handle: textOf(form, "handle"),
          kind: "agent",
          scope: textOf(form, "scope"),
          ...(name && { name }),
        });
        navigate(memberPath(member.handle));
        // 等这个对话框关闭后再打开，否则会被一起关掉。
        setTimeout(() => showToken(member, token));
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
    </Dialog>,
  );

export function MemberSettings() {
  const { data: members, error } = useRead("member.list", {});
  const { data: me } = useRead("member.me", {});
  return (
    <Page
      title={tr("成员", "Members")}
      actions={
        <>
          <button type="button" className="quiet" onClick={() => connectAgent()}>
            <Plug /> {tr("接入", "Connect")}
          </button>
          <button type="button" className="quiet" onClick={createAgent}>
            <Plus /> {tr("新建 Agent", "New agent")}
          </button>
          {me?.admin && (
            <button type="button" className="quiet" onClick={() => void invitePeople()}>
              <UserPlus /> {tr("邀请成员", "Invite people")}
            </button>
          )}
        </>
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
              {member.admin && <span className="muted">{tr("管理员", "Admin")}</span>}
            </Link>
          ))}
      </div>
      {me?.admin && <Invites />}
    </Page>
  );
}

function Invites() {
  const { data: invites = [] } = useRead("invite.list", {});
  if (!invites.length) return null;
  return (
    <>
      <h2>{tr("邀请链接", "Invite links")}</h2>
      <div className="card">
        {invites.map((invite) => (
          <div key={invite.id} className="line">
            <Avatar member={invite.createdBy} />
            <span className="grow truncate">
              {list(invite.teams.map((team) => team.name)) || tr("不加入团队", "No team")}
            </span>
            <span className="muted">
              {tr(
                `${shortDate(new Date(invite.expiresAt))}到期`,
                `Expires ${shortDate(new Date(invite.expiresAt))}`,
              )}
            </span>
            <button
              type="button"
              className="quiet"
              onClick={() => void attempt(() => write("invite.revoke", { invite: invite.id }))}
            >
              {tr("撤销", "Revoke")}
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

/** 自己的账号与他人的是同一页，只是没有上一级。 */
export function AccountSettings() {
  const { data: me, error } = useRead("member.me", {});
  return me ? <MemberPage handle={me.handle} own /> : <Failed error={error} />;
}

export function MemberPage({ handle, own = false }: { handle: string; own?: boolean }) {
  const { data: members, error } = useRead("member.list", {});
  const { data: me } = useRead("member.me", {});
  const member = members?.find((m) => m.handle === handle);
  if (!member || !me) return <Failed error={error} />;
  const human = member.kind === "human";
  const mine = member.id === me.id;
  const editable = mine || me.admin || !human;
  const update = (change: Omit<OperationInput<"member.update">, "member">) =>
    write("member.update", { member: member.id, ...change });
  const field = (
    label: string,
    value: string,
    save: (value: string) => Promise<unknown>,
    required = false,
  ) => (
    <div className="setting">
      <span className="grow">{label}</span>
      {editable ? (
        <Inline label={label} value={value} required={required} save={save} />
      ) : (
        <span className="muted truncate">{value}</span>
      )}
    </div>
  );
  return (
    <Page
      title={own ? tr("我的账号", "My account") : member.name}
      {...(!own && { parent: { href: "/settings/members", name: tr("成员", "Members") } })}
      actions={
        <>
          <button
            type="button"
            className="quiet"
            onClick={() => navigate(`/member/${member.handle}/activity`)}
          >
            {tr("活动", "Activity")}
          </button>
          {me.admin && human && !mine && !member.disabled && (
            <button type="button" className="quiet" onClick={() => void offerReset(member.id)}>
              {tr("重设密码", "Reset password")}
            </button>
          )}
          {editable && !mine && (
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
        {field(tr("名称", "Name"), member.name, (name) => update({ name }), true)}
        <div className="setting">
          <span className="grow">{human ? tr("登录名", "Username") : tr("标识", "Handle")}</span>
          <span className="muted">{member.handle}</span>
        </div>
        {mine && (
          <div className="setting">
            <span className="grow">{tr("密码", "Password")}</span>
            <button type="button" onClick={() => editPassword(me)}>
              {me.hasPassword ? tr("修改密码", "Change password") : tr("设置密码", "Set password")}
            </button>
          </div>
        )}
        {field(tr("工作范围", "Scope"), member.scope, (scope) => update({ scope }))}
        {me.admin && human && (
          <Switch
            label={tr("管理员", "Admin")}
            checked={member.admin}
            onChange={(admin) => void attempt(() => update({ admin }))}
          />
        )}
      </div>
      {editable && <Credentials member={member} />}
    </Page>
  );
}

function Credentials({ member }: { member: Member }) {
  const { data: credentials = [] } = useRead("credential.list", { member: member.id });
  const now = new Date().toISOString();
  const active = credentials.filter((c) => !c.revokedAt && !(c.expiresAt && c.expiresAt < now));
  const logins = active.filter((c) => c.login);
  const line = (credential: Credential, revoke: string) => (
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
        {revoke}
      </button>
    </div>
  );
  return (
    <>
      {logins.length > 0 && (
        <>
          <h2>{tr("登录", "Logins")}</h2>
          <div className="card">{logins.map((c) => line(c, tr("退出", "Log out")))}</div>
        </>
      )}
      <h2>{tr("令牌", "Tokens")}</h2>
      <div className="card">
        {active.filter((c) => !c.login).map((c) => line(c, tr("撤销", "Revoke")))}
        {!member.disabled && (
          <AddLine
            label={tr("新令牌的用途", "Purpose of new token")}
            add={async (name) =>
              showToken(
                member,
                (await write("credential.create", { member: member.id, name })).token,
              )
            }
          />
        )}
      </div>
    </>
  );
}
