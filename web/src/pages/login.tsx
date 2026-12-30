import { type FormEvent, useState } from "react";
import { signIn } from "../api.ts";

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
      <h1>Planear</h1>
      <input
        name="token"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
        aria-label="令牌"
        placeholder="令牌"
      />
      <button type="submit" className="primary">
        登录
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
