import { UsersRound } from "lucide-react";
import type { Me } from "../../../src/contract/index.ts";
import { changePassword, read, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Dialog } from "../ui/dialog.tsx";
import { attempt, openDialog, toast } from "../ui/overlay.tsx";
import { NewPassword } from "./password.tsx";

/** 只返回一次的令牌或链接。 */
export const showSecret = (title: string, label: string, value: string | null) =>
  value &&
  openDialog(
    <Dialog
      title={title}
      submit={tr("复制", "Copy")}
      onSubmit={async () => {
        // 复制失败时对话框留着，可以手动选取。
        await navigator.clipboard.writeText(value);
        toast(tr("已复制", "Copied"));
      }}
    >
      <input readOnly className="token" aria-label={label} value={value} />
    </Dialog>,
  );

const linkOf = (path: string | null) => path && location.origin + path;

export const invitePeople = (team?: string) =>
  attempt(async () => {
    const teams = await read("team.list", {});
    openDialog(
      <Dialog
        title={tr("邀请成员", "Invite people")}
        submit={tr("生成链接", "Create link")}
        onSubmit={async (form) => {
          const { path } = await write("invite.create", { teams: form.getAll("team").map(String) });
          // 等这个对话框关闭后再打开，否则会被一起关掉。
          setTimeout(() =>
            showSecret(
              tr("链接只显示这一次，7 天内有效", "This link is shown only once and lasts 7 days"),
              tr("邀请链接", "Invite link"),
              linkOf(path),
            ),
          );
        }}
      >
        {teams.length > 0 && (
          <fieldset className="pills" aria-label={tr("加入团队", "Teams to join")}>
            {teams.map(({ id, name }) => (
              <label key={id}>
                <input type="checkbox" name="team" value={id} defaultChecked={id === team} />
                <UsersRound /> {name}
              </label>
            ))}
          </fieldset>
        )}
      </Dialog>,
    );
  });

export const offerReset = (member: string) =>
  attempt(async () => {
    const { path } = await write("member.reset_password", { member });
    showSecret(
      tr("链接只显示这一次，24 小时内有效", "This link is shown only once and lasts 24 hours"),
      tr("重设密码的链接", "Password reset link"),
      linkOf(path),
    );
  });

export const editPassword = (me: Me) =>
  openDialog(
    <Dialog
      title={me.hasPassword ? tr("修改密码", "Change password") : tr("设置密码", "Set password")}
      submit={tr("保存", "Save")}
      onSubmit={async (form) => {
        await changePassword({
          current: String(form.get("current") ?? ""),
          password: String(form.get("password")),
        });
        toast(tr("密码已保存", "Password saved"));
      }}
    >
      {/* 供密码管理器认出是哪个账号。 */}
      <input hidden readOnly name="username" autoComplete="username" value={me.handle} />
      {me.hasPassword && (
        <input
          name="current"
          type="password"
          required
          data-focus
          autoComplete="current-password"
          aria-label={tr("当前密码", "Current password")}
          placeholder={tr("当前密码", "Current password")}
        />
      )}
      <NewPassword data-focus={!me.hasPassword || undefined} />
    </Dialog>,
  );
