import { ArrowUp } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { read, saveDraft, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { attempt } from "../ui/overlay.tsx";
import { MarkdownField } from "./field.tsx";
import { AttachButton } from "./uploads.tsx";

type Target = { kind: "comment"; issue: string } | { kind: "reply"; discussion: string };

/** 停止输入后多久保存草稿。 */
const SAVE_DELAY = 800;

/** 写评论或回复。发送失败时保留文字。给出 draftOf 时未发出的内容自动存为草稿。 */
export function Composer({
  label,
  send,
  draftOf,
  placeholder = tr(`${label}…`, `${label}…`),
  compact = false,
}: {
  label: string;
  placeholder?: string;
  /** 没写内容时只有一行字，不画框。 */
  compact?: boolean;
  send: (body: string, draft?: string) => Promise<unknown>;
  draftOf?: Target;
}) {
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const draft = useRef<string | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** 保存逐个进行，发送要等前一次保存完，否则会留下已发出的草稿。 */
  const saving = useRef<Promise<unknown>>(Promise.resolve());

  const store = (body: string) => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (!draftOf) return;
    saving.current = saving.current.then(async () => {
      if (body.trim()) draft.current = await saveDraft({ ...draftOf, body });
      else if (draft.current) {
        await write("draft.delete", { draft: draft.current });
        draft.current = undefined;
      }
    });
    // 草稿没存上不打断输入，下次输入再试。
    saving.current = saving.current.catch(() => {});
  };
  const latest = useRef(store);
  latest.current = store;

  const key = JSON.stringify(draftOf);
  useEffect(() => {
    if (!key) return;
    let current = true;
    const { kind: _, ...target } = JSON.parse(key) as Target;
    void read("draft.list", target).then(
      ([saved]) => {
        const element = field.current;
        // 读取期间已开始输入的，以输入为准。
        if (!current || !saved || !element || element.value) return;
        element.value = saved.body;
        draft.current = saved.id;
      },
      () => {},
    );
    const element = field.current;
    return () => {
      current = false;
      // 离开页面时还没到保存时间的，立即保存。
      if (timer.current !== undefined && element) latest.current(element.value);
    };
  }, [key]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = field.current?.value.trim();
    if (!body || busy) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    setBusy(true);
    await saving.current;
    const sent = await attempt(() => send(body, draft.current));
    if (sent) {
      draft.current = undefined;
      if (field.current) field.current.value = "";
    }
    setBusy(false);
  };
  return (
    <form className={compact ? "composer compact" : "composer"} onSubmit={submit}>
      <MarkdownField
        ref={field}
        name="body"
        rows={1}
        aria-label={label}
        placeholder={placeholder}
        onChange={(event) => {
          if (!draftOf) return;
          const { value } = event.target;
          clearTimeout(timer.current);
          timer.current = setTimeout(() => store(value), SAVE_DELAY);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void submit(event);
          // 离开但留住写的内容。对话框里的 Esc 由对话框处理。
          if (event.key === "Escape" && !event.currentTarget.closest("dialog")) {
            store(event.currentTarget.value);
            event.currentTarget.blur();
          }
        }}
      />
      <AttachButton field={() => field.current} />
      <button
        type="submit"
        className="icon"
        aria-label={tr("发送", "Send")}
        title={tr("发送 ⌘↵", "Send ⌘↵")}
        disabled={busy}
      >
        <ArrowUp />
      </button>
    </form>
  );
}
