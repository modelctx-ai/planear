import { InputRange } from "dom-input-range";
import {
  Bold,
  Code,
  Heading,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Strikethrough,
  TextQuote,
} from "lucide-react";
import { Fragment, type ReactNode, useLayoutEffect, useReducer, useRef } from "react";
import { tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { keyName, keyText } from "../ui/keys.ts";
import {
  active,
  type Edit,
  enter,
  type Format,
  indent,
  link,
  moveLines,
  toggle,
} from "./format.ts";

const stateOf = ({ value, selectionStart, selectionEnd }: HTMLTextAreaElement) => ({
  text: value,
  start: selectionStart,
  end: selectionEnd,
});

/** 照改动写进输入框，可以撤销，也会触发 input 事件。 */
export function apply(field: HTMLTextAreaElement, { from, to, insert, select }: Edit) {
  field.focus();
  field.setSelectionRange(from, to);
  if (insert) document.execCommand("insertText", false, insert);
  else if (from < to) document.execCommand("delete");
  field.setSelectionRange(...select);
}
export const format = (field: HTMLTextAreaElement, kind: Format) =>
  apply(field, toggle(stateOf(field), kind));

/** 不去读剪贴板，那会弹出授权。光标停在括号里，接着粘贴即可。 */
const addLink = (field: HTMLTextAreaElement) => apply(field, link(stateOf(field)));

const KEYS: Record<string, Format> = {
  "mod+b": "bold",
  "mod+i": "italic",
  "mod+e": "code",
  "mod+shift+x": "strike",
  "mod+shift+7": "tasks",
  "mod+shift+8": "bullets",
  "mod+shift+9": "numbers",
};

/** 输入框里改格式、续写列表的键，处理了的返回真。 */
export function formatKey(event: KeyboardEvent): boolean {
  const field = event.target as HTMLTextAreaElement;
  if (event.isComposing || event.keyCode === 229) return false;
  // 与 ⇧ 同按的数字键，key 是 & * 这些字符。
  const digit = /^Digit(\d)$/.exec(event.code)?.[1];
  const mod = event.metaKey || event.ctrlKey;
  const name = digit && mod && event.shiftKey ? `mod+shift+${digit}` : keyName(event);
  const kind = KEYS[name];
  if (kind) {
    format(field, kind);
    return true;
  }
  const state = stateOf(field);
  if (name === "mod+k" && state.start < state.end) {
    addLink(field);
    return true;
  }
  const edit =
    name === "Enter"
      ? enter(state)
      : name === "Tab" || name === "shift+Tab"
        ? indent(state, event.shiftKey)
        : name === "alt+ArrowUp" || name === "alt+ArrowDown"
          ? moveLines(state, name === "alt+ArrowUp" ? -1 : 1)
          : null;
  if (edit) apply(field, edit);
  return edit !== null;
}

const BUTTONS: [Format | "link", string, ReactNode][][] = [
  [["h2", tr("标题", "Heading"), <Heading key="h2" />]],
  [
    ["bold", tr("加粗", "Bold"), <Bold key="bold" />],
    ["italic", tr("斜体", "Italic"), <Italic key="italic" />],
    ["strike", tr("删除线", "Strikethrough"), <Strikethrough key="strike" />],
    ["code", tr("代码", "Code"), <Code key="code" />],
    ["link", tr("链接", "Link"), <Link key="link" />],
  ],
  [
    ["bullets", tr("无序列表", "Bulleted list"), <List key="bullets" />],
    ["numbers", tr("有序列表", "Numbered list"), <ListOrdered key="numbers" />],
    ["tasks", tr("清单", "Checklist"), <ListChecks key="tasks" />],
    ["quote", tr("引用", "Quote"), <TextQuote key="quote" />],
  ],
];
const hintOf = (kind: Format | "link") => {
  const key = kind === "link" ? "mod+k" : Object.keys(KEYS).find((name) => KEYS[name] === kind);
  return key ? ` ${keyText(key)}` : "";
};

/** 选中文字后浮在上方。焦点留在输入框，键盘用快捷键，不进入它。 */
export function FormatBar({ field }: { field: HTMLTextAreaElement }) {
  const box = useRef<HTMLDivElement>(null);
  const [, moved] = useReducer((n: number) => n + 1, 0);
  const state = stateOf(field);
  const on = active(state);
  useLayoutEffect(() => {
    const bar = box.current;
    if (!bar) return;
    if (!bar.matches(":popover-open")) bar.showPopover();
    const place = () => {
      const { selectionStart: start, selectionEnd: end } = field;
      if (start === end) return;
      const range = new InputRange(field, start, end);
      const first = range.getClientRects()[0] ?? range.getBoundingClientRect();
      const visible = field.getBoundingClientRect();
      const top = Math.max(first.top, visible.top) - bar.offsetHeight - 6;
      const left = Math.min(first.left, innerWidth - bar.offsetWidth - 8);
      bar.style.left = `${Math.max(8, left)}px`;
      bar.style.top = `${top >= 8 ? top : first.bottom + 6}px`;
    };
    place();
    addEventListener("scroll", place, true);
    addEventListener("resize", place);
    return () => {
      removeEventListener("scroll", place, true);
      removeEventListener("resize", place);
    };
  });
  return (
    <div
      ref={box}
      popover="manual"
      className="format-bar"
      role="toolbar"
      aria-label={tr("格式", "Formatting")}
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
    >
      {BUTTONS.map((group, index) => (
        <Fragment key={group[0]?.[0]}>
          {index > 0 && <i />}
          {group.map(([kind, label, icon]) => (
            <IconButton
              key={kind}
              label={label + hintOf(kind)}
              pressed={kind !== "link" && on.has(kind)}
              onClick={() => {
                if (kind === "link") addLink(field);
                else format(field, kind);
                moved();
              }}
            >
              {icon}
            </IconButton>
          ))}
        </Fragment>
      ))}
    </div>
  );
}
