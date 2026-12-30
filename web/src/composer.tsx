import { ArrowUp } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { attempt } from "./ui.tsx";

/** 写评论或回复。发送失败时保留文字。 */
export function Composer({
  label,
  send,
  autoFocus = false,
}: {
  label: string;
  send: (body: string) => Promise<unknown>;
  autoFocus?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const field = form.current?.elements.namedItem("body") as HTMLTextAreaElement;
    const body = field.value.trim();
    if (!body || busy) return;
    setBusy(true);
    if (await attempt(() => send(body))) field.value = "";
    setBusy(false);
  };
  return (
    <form className="composer" ref={form} onSubmit={submit}>
      <textarea
        name="body"
        rows={1}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={label}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit(event);
        }}
      />
      <button type="submit" className="icon" aria-label="发送" title="发送 ⌘↵" disabled={busy}>
        <ArrowUp />
      </button>
    </form>
  );
}
