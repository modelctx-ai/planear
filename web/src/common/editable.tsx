import { useRef, useState } from "react";
import { ApiError } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { toast } from "../ui/overlay.tsx";
import type { TextPlace } from "./checklist.tsx";
import { MarkdownField } from "./field.tsx";
import { Markdown } from "./markdown.tsx";

/**
 * 点击文字即可编辑，离开、⌘↵ 或 Esc 保存。想放弃用 ⌘Z 或历史版本。
 * 以开始编辑时的版本提交；期间被他人改过则保留草稿并提示，再次保存才覆盖。
 */
export function Editable({
  label,
  value,
  version,
  save,
  title = false,
  place,
  writing = false,
  onClose,
}: {
  label: string;
  value: string;
  version: number;
  save: (value: string, version: number) => Promise<unknown>;
  title?: boolean;
  place?: TextPlace;
  /** 一出现就在编辑。 */
  writing?: boolean;
  /** 编辑结束，不论是否保存。 */
  onClose?: () => void;
}) {
  const [draft, setDraft] = useState<{ text: string; version: number } | null>(
    writing ? { text: value, version } : null,
  );
  const close = () => {
    setDraft(null);
    onClose?.();
  };
  /** 正在保存或已存好。存好到输入框消失之前还会收到按键，再存一次会与自己冲突。 */
  const saving = useRef(false);

  const finish = async () => {
    if (!draft || saving.current) return;
    const text = draft.text.trim();
    if (text === value.trim() || (title && !text)) return close();
    saving.current = true;
    try {
      await save(text, draft.version);
      close();
    } catch (error) {
      if (error instanceof ApiError && error.failure.code === "version_conflict") {
        const latest = error.failure.facts.version ?? version;
        setDraft({ text: draft.text, version: latest });
        toast(
          tr(
            `${label}在你编辑时已被修改，再次保存将覆盖`,
            `${label} changed while you were editing. Save again to overwrite`,
          ),
          true,
        );
      } else toast(error instanceof Error ? error.message : String(error), true);
      saving.current = false;
    }
  };

  if (draft) {
    const Field = title ? "textarea" : MarkdownField;
    return (
      <Field
        className={title ? "editing title" : "editing"}
        aria-label={label}
        autoFocus
        value={draft.text}
        onChange={(event) => setDraft({ ...draft, text: event.target.value })}
        onBlur={(event) => {
          // 上传完会回到输入框，此时离开不算写完。
          if (event.target.dataset.uploading === undefined) void finish();
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const enter = event.key === "Enter" && (title || event.metaKey || event.ctrlKey);
          if (enter || event.key === "Escape") {
            event.preventDefault();
            void finish();
          }
        }}
      />
    );
  }
  const edit = () => {
    saving.current = false;
    setDraft({ text: value, version });
  };
  if (title) {
    return (
      <h1 className="editable">
        <button type="button" className="bare" onClick={edit}>
          {value}
        </button>
      </h1>
    );
  }
  if (!value) {
    return (
      <button type="button" className="editable placeholder bare" onClick={edit}>
        {tr(`添加${label}`, `Add ${label.toLowerCase()}`)}
      </button>
    );
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: 内含链接，不能用 button
    <div
      className="editable"
      role="button"
      tabIndex={0}
      aria-label={tr(`编辑${label}`, `Edit ${label.toLowerCase()}`)}
      onClick={(event) => {
        const selecting = !getSelection()?.isCollapsed;
        if (!selecting && !(event.target as Element).closest("a, button, input, summary")) edit();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.target !== event.currentTarget) return;
        event.preventDefault();
        edit();
      }}
    >
      <Markdown text={value} place={place} />
    </div>
  );
}
