import { type FormEvent, useState } from "react";
import { signIn } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";

export function Login() {
  const [error, setError] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const token = String(new FormData(event.currentTarget).get("token"));
    setError("");
    await signIn(token).catch((reason: Error) => setError(reason.message));
  };
  return (
    <form className="login" onSubmit={submit}>
      <h1>
        <img className="on-light" src="/icon.svg" width="28" height="28" alt="" />
        <img className="on-dark" src="/icon-dark.svg" width="28" height="28" alt="" />
        Signal
      </h1>
      <input
        name="token"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
        aria-label={tr("令牌", "Token")}
        placeholder={tr("令牌", "Token")}
      />
      <button type="submit" className="primary">
        {tr("登录", "Log in")}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
