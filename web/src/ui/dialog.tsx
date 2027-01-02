import { X } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { tr } from "../lib/i18n.ts";
import { IconButton } from "./controls.tsx";
import { keyName, keyText } from "./keys.ts";
import { attempt, closeDialog, openDialog } from "./overlay.tsx";

export function Dialog({
  title,
  submit,
  onSubmit,
  onDismiss,
  className = "",
  heading,
  tools,
  extra,
  ready = true,
  keys = {},
  children,
}: {
  title: string;
  /** 只供查看的对话框没有提交按钮。 */
  submit?: string;
  /** 抛出错误或得到 false 时对话框保持打开。alt 为按住 ⌥ 提交。 */
  onSubmit?: (form: FormData, alt: boolean) => Promise<unknown>;
  /** 未提交就关闭时调用。 */
  onDismiss?: (form: FormData) => void;
  className?: string;
  /** 排在标题之前，如所属项目。 */
  heading?: ReactNode;
  /** 关闭按钮之前的按钮。 */
  tools?: ReactNode;
  /** 提交按钮左侧的内容。 */
  extra?: ReactNode;
  /** 必填的还没填时不能提交。 */
  ready?: boolean;
  /** 只在对话框内有效的快捷键，名称见 keyName。 */
  keys?: Record<string, () => void>;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  /** 失败提示出来时就能再提交，不等重新渲染。 */
  const sending = useRef(false);
  const alt = useRef(false);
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
    if (sending.current || !onSubmit) return;
    sending.current = true;
    const form = new FormData(event.currentTarget);
    const held = alt.current;
    alt.current = false;
    setBusy(true);
    let stay = false;
    const sent = await attempt(async () => {
      try {
        stay = (await onSubmit(form, held)) === false;
      } finally {
        sending.current = false;
      }
    });
    if (sent && !stay) closeDialog();
    else setBusy(false);
  };
  return (
    <dialog
      ref={box}
      className={`dialog ${className}`}
      tabIndex={-1}
      aria-labelledby={titleId}
      onClose={dismiss}
    >
      <form
        onSubmit={send}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            alt.current = event.altKey;
            if (ready) event.currentTarget.requestSubmit();
            return;
          }
          const run = keys[keyName(event.nativeEvent)];
          if (!run) return;
          event.preventDefault();
          run();
        }}
      >
        <header>
          {heading}
          <h2 id={titleId}>{title}</h2>
          <span className="grow" />
          {tools}
          <IconButton label={tr("关闭", "Close")} onClick={dismiss}>
            <X />
          </IconButton>
        </header>
        {children}
        {submit && (
          <footer>
            {extra}
            <button
              type="submit"
              className="primary"
              title={`${submit} ${keyText("mod+Enter")}`}
              disabled={busy || !ready}
            >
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
