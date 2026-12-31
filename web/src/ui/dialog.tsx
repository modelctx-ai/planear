import { X } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { tr } from "../lib/i18n.ts";
import { IconButton } from "./controls.tsx";
import { attempt, closeDialog, openDialog } from "./overlay.tsx";

export function Dialog({
  title,
  submit,
  onSubmit,
  onDismiss,
  children,
}: {
  title: string;
  /** 只供查看的对话框没有提交按钮。 */
  submit?: string;
  /** 抛出错误时对话框保持打开。 */
  onSubmit?: (form: FormData) => Promise<unknown>;
  /** 未提交就关闭时调用。 */
  onDismiss?: (form: FormData) => void;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    box.current?.showModal();
    // 没有要填的内容时焦点落在对话框本身，不落在关闭按钮上。
    (box.current?.querySelector<HTMLElement>("[data-focus]") ?? box.current)?.focus();
  }, []);
  const dismiss = () => {
    const form = box.current?.querySelector("form");
    if (form && !busy) onDismiss?.(new FormData(form));
    closeDialog();
  };
  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !onSubmit) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    if (await attempt(() => onSubmit(form))) closeDialog();
    else setBusy(false);
  };
  return (
    <dialog ref={box} className="dialog" tabIndex={-1} aria-labelledby={titleId} onClose={dismiss}>
      <form
        onSubmit={send}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.requestSubmit();
          }
        }}
      >
        <header>
          <h2 id={titleId}>{title}</h2>
          <IconButton label={tr("关闭", "Close")} onClick={dismiss}>
            <X />
          </IconButton>
        </header>
        {children}
        {submit && (
          <footer>
            <button type="submit" className="primary" disabled={busy}>
              {submit}
            </button>
          </footer>
        )}
      </form>
    </dialog>
  );
}

export const textOf = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

/** 只需要一段文字的操作，如原因或交接说明。 */
export function askText(
  title: string,
  placeholder: string,
  submit: string,
  run: (text: string) => Promise<unknown>,
) {
  openDialog(
    <Dialog title={title} submit={submit} onSubmit={(form) => run(textOf(form, "text"))}>
      <textarea name="text" required data-focus rows={4} placeholder={placeholder} />
    </Dialog>,
  );
}
