import {
  autoUpdate,
  FloatingFocusManager,
  FloatingPortal,
  flip,
  inline,
  offset,
  safePolygon,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
} from "@floating-ui/react";
import { Pencil, Unlink } from "lucide-react";
import { type FormEvent, type ReactNode, type SyntheticEvent, useState } from "react";
import type { LinkChange } from "../../../src/contract/body-links.ts";
import { readLink } from "../../../src/contract/link-target.ts";
import { useLinkTitle } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { textOf } from "../ui/dialog.tsx";
import { attempt } from "../ui/overlay.tsx";
import { ShowsUrl } from "./links.tsx";

interface Props {
  url: string;
  /** 另写的显示文字，没有时为空。 */
  text: string;
  save: (change: LinkChange) => Promise<unknown>;
  /** 可以取消链接，只留文字。 */
  removable?: boolean;
  children: ReactNode;
}

/** 网址没写 https:// 时补上，站内路径不变。 */
const complete = (url: string) => (/^([a-z][\w+.-]*:|\/)/i.test(url) ? url : `https://${url}`);

/** 鼠标停在链接上，或用键盘移到链接时，出现可编辑的工具条。触屏上没有悬停，改原文。 */
export function LinkEditor({ children, removable = false, ...link }: Props) {
  const { url, save } = link;
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const toggle = (next: boolean, event?: Event, reason?: string) => {
    // 关闭后焦点从工具条回到链接，不因此又打开。
    const from = reason === "focus" && event instanceof FocusEvent ? event.relatedTarget : event;
    if (next && (!from || (from instanceof Element && from.closest(".link-bar")))) return;
    setOpen(next);
    if (!next) setEditing(false);
  };
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: toggle,
    placement: "top-start",
    middleware: [inline(), offset(6), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    // 填写时鼠标移开不关。
    useHover(context, {
      enabled: !editing,
      mouseOnly: true,
      delay: { open: 350, close: 150 },
      handleClose: safePolygon(),
    }),
    useFocus(context, { enabled: !editing }),
    useDismiss(context),
  ]);
  /** 外层的正文点一下就进入编辑，这里的点击和按键不传过去。 */
  const stop = (event: SyntheticEvent) => event.stopPropagation();
  const unlink = () => {
    const shown = refs.domReference.current?.textContent ?? "";
    // 只写了网址的留下显示的标题。
    void attempt(() => save(link.text ? { url: null } : { url: null, text: shown }));
    toggle(false);
  };
  return (
    <>
      <span ref={refs.setReference} {...getReferenceProps()}>
        <ShowsUrl value={true}>{children}</ShowsUrl>
      </span>
      {open && (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false} initialFocus={-1}>
            <div
              ref={refs.setFloating}
              className="link-bar"
              role="dialog"
              aria-label={tr("链接", "Link")}
              style={floatingStyles}
              {...getFloatingProps({ onClick: stop, onKeyDown: stop })}
            >
              {editing ? (
                <LinkForm {...link} close={() => toggle(false)} />
              ) : (
                <>
                  <span className="truncate">{url}</span>
                  <IconButton label={tr("编辑链接", "Edit link")} onClick={() => setEditing(true)}>
                    <Pencil />
                  </IconButton>
                  {removable && (
                    <IconButton label={tr("取消链接", "Remove link")} onClick={unlink}>
                      <Unlink />
                    </IconButton>
                  )}
                </>
              )}
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}

function LinkForm({ url, text, save, close }: Omit<Props, "children"> & { close: () => void }) {
  const [busy, setBusy] = useState(false);
  // 文字留空就显示查到的标题，先给出来看。
  const title = useLinkTitle(url) ?? readLink(url)?.title ?? url;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = { text: textOf(form, "text"), url: complete(textOf(form, "url")) };
    const change: LinkChange = {
      ...(next.text !== text && { text: next.text }),
      ...(next.url !== url && { url: next.url }),
    };
    setBusy(true);
    if (!Object.keys(change).length || (await attempt(() => save(change)))) close();
    else setBusy(false);
  };
  return (
    <form onSubmit={submit}>
      <label>
        {tr("文字", "Text")}
        <input name="text" autoFocus defaultValue={text} placeholder={title} />
      </label>
      <label>
        {tr("网址", "URL")}
        <input name="url" required defaultValue={url} />
      </label>
      <button type="submit" className="primary" disabled={busy}>
        {tr("确认", "Confirm")}
      </button>
    </form>
  );
}
