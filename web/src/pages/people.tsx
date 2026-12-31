import { Ellipsis, Plus, Settings, X } from "lucide-react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { MemberKind, Team } from "../../../src/contract/index.ts";
import { memberItems } from "../actions.tsx";
import { EventFeed } from "../activity.tsx";
import { useRead, write } from "../api.ts";
import { Avatar, Time } from "../bits.tsx";
import { createTeam } from "../cycles.tsx";
import {
  attempt,
  Dialog,
  Empty,
  Failed,
  IconButton,
  openDialog,
  openMenu,
  PageHeader,
  textOf,
  toast,
} from "../ui.tsx";
import { AddLine, Inline, Page } from "./settings.tsx";

/** 设置中的成员、凭据与团队。 */

const memberPath = (handle: string) => `/settings/members/${handle}`;

/** 令牌只在签发时返回一次。 */
const showToken = (token: string | null) =>
  token &&
  openDialog(
    <Dialog
      title="令牌只显示这一次"
      submit="复制"
      onSubmit={async () => {
        // 复制失败时对话框留着，可以手动选取。
        await navigator.clipboard.writeText(token);
        toast("已复制");
      }}
    >
      <input readOnly className="token" aria-label="新令牌" value={token} />
    </Dialog>,
  );

const createMember = () =>
  openDialog(
    <Dialog
      title="新建成员"
      submit="新建"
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
          aria-label="标识"
          placeholder="标识，如 frontend"
        />
        <input name="name" aria-label="名称" placeholder="名称" />
      </div>
      <input name="scope" aria-label="工作范围" placeholder="工作范围" />
      <div className="properties-row">
        <select name="kind" aria-label="类型">
          <option value="agent">Agent</option>
          <option value="human">人</option>
        </select>
      </div>
    </Dialog>,
  );

export function MemberSettings() {
  const { data: members, error } = useRead("member.list", {});
  return (
    <Page
      title="成员"
      actions={
        <button type="button" className="quiet" onClick={createMember}>
          <Plus /> 新建成员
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

/** 某个成员的全部操作。 */
export function MemberActivity({ handle }: { handle: string }) {
  const { data: members, error } = useRead("member.list", {});
  const member = members?.find((m) => m.handle === handle);
  if (!member) return members ? <Empty>没有这个成员</Empty> : <Failed error={error} />;
  return (
    <>
      <PageHeader
        title={
          <>
            <Avatar member={member} />
            <h1>{member.name}</h1>
          </>
        }
        actions={
          <IconButton label="成员设置" onClick={() => navigate(memberPath(handle))}>
            <Settings />
          </IconButton>
        }
      />
      <EventFeed member={member.id} />
    </>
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
      actions={
        <>
          <button
            type="button"
            className="quiet"
            onClick={() => navigate(`/member/${member.handle}`)}
          >
            活动
          </button>
          {member.id !== me?.id && (
            <button
              type="button"
              className="quiet"
              onClick={() => void attempt(() => update({ disabled: !member.disabled }))}
            >
              {member.disabled ? "启用" : "停用"}
            </button>
          )}
        </>
      }
    >
      <div className="card">
        <div className="setting">
          <span className="grow">名称</span>
          <Inline label="名称" value={member.name} required save={(name) => update({ name })} />
        </div>
        <div className="setting">
          <span className="grow">工作范围</span>
          <Inline label="工作范围" value={member.scope} save={(scope) => update({ scope })} />
        </div>
      </div>
      <h2>令牌</h2>
      <div className="card">
        {active.map((credential) => (
          <div key={credential.id} className="line">
            <span className="grow truncate">{credential.name || "未命名"}</span>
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
              撤销
            </button>
          </div>
        ))}
        {!member.disabled && (
          <AddLine
            label="新令牌的用途"
            add={async (name) =>
              showToken((await write("credential.create", { member: member.id, name })).token)
            }
          />
        )}
      </div>
    </Page>
  );
}

export function TeamSettings() {
  const { data: teams, error } = useRead("team.list", {});
  return (
    <Page
      title="团队"
      actions={
        <button type="button" className="quiet" onClick={() => createTeam(() => {})}>
          <Plus /> 新建团队
        </button>
      }
    >
      <Failed error={error} />
      {teams?.map((team) => (
        <TeamCard key={team.id} team={team} />
      ))}
    </Page>
  );
}

function TeamCard({ team }: { team: Team }) {
  const update = (change: {
    key?: string;
    name?: string;
    addMembers?: string[];
    removeMembers?: string[];
  }) => write("team.update", { team: team.id, ...change });
  const addMember = (anchor: Element) =>
    attempt(async () => {
      const items = await memberItems(undefined, (id) => {
        if (id) void attempt(() => update({ addMembers: [id] }));
      });
      const joined = new Set(team.members.map((m) => m.id));
      openMenu({
        anchor,
        placeholder: "添加成员",
        items: items.filter(({ key }) => key && !joined.has(key)),
      });
    });
  return (
    <section aria-label={team.name}>
      <div className="line heading">
        <Inline label="团队名称" value={team.name} required save={(name) => update({ name })} />
        <span className="grow" />
        <Inline
          label="团队短码"
          value={team.key}
          required
          save={(key) => update({ key: key.toUpperCase() })}
        />
        <IconButton label="添加成员" onClick={(event) => void addMember(event.currentTarget)}>
          <Plus />
        </IconButton>
        <IconButton
          label={`${team.name}的操作`}
          onClick={(event) =>
            openMenu({
              anchor: event.currentTarget,
              placeholder: team.name,
              items: [
                {
                  key: "delete",
                  label: "删除团队",
                  run: () => void attempt(() => write("team.delete", { team: team.id })),
                },
              ],
            })
          }
        >
          <Ellipsis />
        </IconButton>
      </div>
      <div className="card">
        {team.members.map((member) => (
          <div key={member.id} className="line">
            <Avatar member={member} />
            <span className="grow truncate">{member.name}</span>
            <IconButton
              label={`移出${member.name}`}
              onClick={() => void attempt(() => update({ removeMembers: [member.id] }))}
            >
              <X />
            </IconButton>
          </div>
        ))}
      </div>
    </section>
  );
}
