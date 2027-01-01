import { type FormEvent, type ReactNode, useState, useSyncExternalStore } from "react";
import { navigate } from "wouter/use-browser-location";
import {
  register,
  resetPassword,
  signIn,
  useInvite,
  useRead,
  useReset,
  write,
} from "../lib/api.ts";
import { list, tr } from "../lib/i18n.ts";
import { NewPassword } from "../team/password.tsx";
import { Avatar } from "../ui/bits.tsx";
import { textOf } from "../ui/dialog.tsx";

/** 居中的窄表单，未登录时的各页共用。 */
export function Gate({
  title,
  submit,
  onSubmit,
  children,
  footer,
}: {
  title: string;
  submit: string;
  onSubmit: (form: FormData) => Promise<unknown>;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    await onSubmit(form).catch((reason: Error) => setError(reason.message));
    setBusy(false);
  };
  return (
    <form className="login" onSubmit={send}>
      <h1>
        <img className="on-light" src="/icon.svg" width="28" height="28" alt="" />
        <img className="on-dark" src="/icon-dark.svg" width="28" height="28" alt="" />
        {title}
      </h1>
      {children}
      <button type="submit" className="primary" disabled={busy}>
        {submit}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {footer}
    </form>
  );
}

const Handle = (rest: { placeholder: string; autoFocus?: boolean }) => (
  <input
    name="handle"
    required
    autoComplete="username"
    autoCapitalize="none"
    spellCheck={false}
    aria-label={tr("登录名", "Username")}
    {...rest}
  />
);

export function Login({ footer }: { footer?: ReactNode }) {
  const [byToken, setByToken] = useState(false);
  return (
    <Gate
      key={String(byToken)}
      title="Signal"
      submit={tr("登录", "Log in")}
      onSubmit={(form) =>
        signIn(
          byToken
            ? textOf(form, "token")
            : { handle: textOf(form, "handle"), password: String(form.get("password")) },
        )
      }
      footer={
        <>
          {footer}
          <button type="button" className="quiet" onClick={() => setByToken(!byToken)}>
            {byToken ? tr("用密码登录", "Use a password") : tr("用令牌登录", "Use a token")}
          </button>
        </>
      }
    >
      {byToken ? (
        <input
          name="token"
          type="password"
          autoComplete="off"
          required
          autoFocus
          aria-label={tr("令牌", "Token")}
          placeholder={tr("令牌", "Token")}
        />
      ) : (
        <>
          <Handle autoFocus placeholder={tr("登录名", "Username")} />
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            aria-label={tr("密码", "Password")}
            placeholder={tr("密码", "Password")}
          />
        </>
      )}
    </Gate>
  );
}

/** 链接的密文在 # 之后，浏览器不会把它发给服务器。 */
const useLinkToken = () =>
  useSyncExternalStore(
    (notify) => {
      window.addEventListener("hashchange", notify);
      return () => window.removeEventListener("hashchange", notify);
    },
    () => window.location.hash.slice(1),
  );

export const Broken = ({ error }: { error: Error }) => (
  <Gate
    title={error.message}
    submit={tr("打开 Signal", "Open Signal")}
    onSubmit={async () => open()}
  />
);
const open = (path = "/") => navigate(path, { replace: true });

export function Join({ signedIn }: { signedIn: boolean }) {
  const token = useLinkToken();
  const { data: invite, error } = useInvite(token);
  const { data: me } = useRead("member.me", {}, signedIn);
  const [hasAccount, setHasAccount] = useState(false);
  if (error) return <Broken error={error} />;
  if (!invite) return null;
  const [team] = invite.teams;
  const names = list(invite.teams.map(({ name }) => name)) || invite.workspace;
  const title = tr(`加入${names}`, `Join ${names}`);
  const enter = () => open(team ? `/team/${team.key}` : "/");
  if (signedIn)
    return (
      <Gate
        title={title}
        submit={tr("加入", "Join")}
        onSubmit={async () => {
          await write("invite.accept", { token });
          enter();
        }}
      >
        {me && (
          <p className="who">
            <Avatar member={me} /> {me.name}
          </p>
        )}
      </Gate>
    );
  const toggle = (label: string) => (
    <button type="button" className="quiet" onClick={() => setHasAccount(!hasAccount)}>
      {label}
    </button>
  );
  if (hasAccount) return <Login footer={toggle(tr("注册新账号", "Create an account"))} />;
  return (
    <Gate
      title={title}
      submit={tr("注册", "Sign up")}
      onSubmit={async (form) => {
        await register({
          token,
          name: textOf(form, "name"),
          handle: textOf(form, "handle").toLowerCase(),
          password: String(form.get("password")),
        });
        enter();
      }}
      footer={toggle(tr("已有账号，登录", "I have an account"))}
    >
      <input
        name="name"
        required
        autoFocus
        maxLength={64}
        autoComplete="name"
        aria-label={tr("名称", "Name")}
        placeholder={tr("名称", "Name")}
      />
      <Handle placeholder={tr("登录名，如 li-ming", "Username, e.g. li-ming")} />
      <NewPassword />
    </Gate>
  );
}

export function Reset() {
  const token = useLinkToken();
  const { data: member, error } = useReset(token);
  if (error) return <Broken error={error} />;
  if (!member) return null;
  return (
    <Gate
      title={tr("重设密码", "Reset password")}
      submit={tr("保存并登录", "Save and log in")}
      onSubmit={async (form) => {
        await resetPassword({ token, password: String(form.get("password")) });
        open();
      }}
    >
      <p className="who">
        <Avatar member={member} /> {member.name}
      </p>
      <input hidden readOnly name="username" autoComplete="username" value={member.handle} />
      <NewPassword autoFocus />
    </Gate>
  );
}
