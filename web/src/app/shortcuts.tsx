import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { ACTIONS, type Action } from "../issue/actions.tsx";
import { tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { keyText } from "../ui/keys.ts";
import { closeAside, toggleAside } from "../ui/overlay.tsx";
import { type Command, CREATE, PLACES } from "./commands.tsx";

type Line = [keys: string[], name: string];
const commandLines = (commands: Command[]): Line[] =>
  commands.flatMap(({ keys, name }) => (keys ? [[[keys[0] ?? ""], name] as Line] : []));

/** 每组在哪些页面用得上，用得上的排在最前。 */
const GROUPS: { name: string; at?: RegExp; lines: Line[] }[] = [
  {
    name: tr("任务", "Issues"),
    at: /^\/(issue|issues|my|view|team|project|inbox|archive|search)\b/,
    lines: (Object.values(ACTIONS) as Action[]).flatMap(({ keys, name }) =>
      keys?.[0] ? [[[keys[0]], name] as Line] : [],
    ),
  },
  {
    name: tr("列表", "Lists"),
    at: /^\/(issues|my|view|team|project|archive|search)\b/,
    lines: [
      [["j", "k"], tr("下移、上移", "Move down, up")],
      [["Enter"], tr("打开", "Open")],
      [["mod+Enter"], tr("在新标签页打开", "Open in new tab")],
      [["Space"], tr("预览", "Preview")],
      [["x"], tr("选择", "Select")],
      [["shift+ArrowDown", "shift+ArrowUp"], tr("连续选择", "Extend selection")],
      [["mod+a"], tr("全选", "Select all")],
      [["Escape"], tr("取消选择", "Clear selection")],
      [["t"], tr("折叠或展开分组", "Collapse or expand group")],
      [["alt+t"], tr("折叠或展开全部分组", "Collapse or expand all groups")],
      [["f"], tr("筛选", "Filter")],
      [["shift+f"], tr("移除最后一个条件", "Remove last filter")],
      [["alt+shift+f"], tr("清除全部条件", "Clear all filters")],
      [["shift+v"], tr("显示选项", "Display options")],
      [["alt+v"], tr("存为视图", "Save as view")],
      [["mod+b"], tr("切换列表与看板", "Switch list and board")],
      [["alt+ArrowUp", "alt+ArrowDown"], tr("手动排序时移动", "Move in manual order")],
    ],
  },
  {
    name: tr("任务详情", "Issue page"),
    at: /^\/issue\//,
    lines: [
      [["j", "k"], tr("列表中的下一条、上一条", "Next, previous in the list")],
      [["1", "2"], tr("选择答复", "Choose an answer")],
    ],
  },
  {
    name: tr("看板", "Boards"),
    at: /^\/(project|view)\b/,
    lines: [
      [["ArrowLeft", "ArrowRight"], tr("选相邻的列", "Select next column")],
      [["mod+ArrowLeft", "mod+ArrowRight"], tr("移到相邻的列", "Move to next column")],
    ],
  },
  {
    name: tr("收件箱", "Inbox"),
    at: /^\/inbox\b/,
    lines: [
      [["u"], tr("标为未读或已读", "Mark as unread or read")],
      [["alt+u"], tr("全部标为已读", "Mark all as read")],
      [["h"], tr("稍后提醒", "Snooze")],
      [["e"], tr("移除", "Remove")],
      [["shift+Backspace"], tr("移除全部已读", "Remove all read")],
    ],
  },
  {
    name: tr("通用", "General"),
    lines: [
      [["mod+k"], tr("命令菜单", "Command menu")],
      [["/"], tr("搜索", "Search")],
      ...commandLines(CREATE),
      [["?", "mod+/"], tr("快捷键", "Keyboard shortcuts")],
      [["["], tr("左侧栏", "Left sidebar")],
      [["]"], tr("右侧栏", "Right sidebar")],
      [["mod+Enter"], tr("提交", "Submit")],
      [["mod+z"], tr("撤销", "Undo")],
    ],
  },
  {
    name: tr("标签页", "Tabs"),
    lines: [
      [["alt+n"], tr("新建标签页", "New tab")],
      [["alt+w"], tr("关闭标签页", "Close tab")],
      [["alt+[", "alt+]"], tr("上一个、下一个", "Previous, next")],
    ],
  },
  {
    name: tr("前往", "Go to"),
    lines: [...commandLines(PLACES), [["g s"], tr("设置", "Settings")]],
  },
  {
    name: tr("打开", "Open"),
    lines: [
      [["o i"], tr("任务", "Issue")],
      [["o p"], tr("项目", "Project")],
      [["o t"], tr("团队", "Team")],
      [["o c"], tr("周期", "Cycle")],
      [["o v"], tr("视图", "View")],
      [["o f"], tr("收藏", "Favorite")],
      [["o u"], tr("成员", "Member")],
      [["o d"], tr("文档", "Document")],
    ],
  },
];

/** 不挡住页面，可以边看边试。 */
function Shortcuts() {
  const [location] = useLocation();
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeAside();
    };
    window.addEventListener("keydown", listen, { capture: true });
    return () => window.removeEventListener("keydown", listen, { capture: true });
  }, []);
  const wanted = text.trim().toLowerCase();
  const matches = ([keys, name]: Line) =>
    name.toLowerCase().includes(wanted) ||
    keys.some(
      (key) => keyText(key).toLowerCase().replaceAll(" ", "") === wanted.replaceAll(" ", ""),
    );
  const usable = (at?: RegExp) => Number(!at?.test(location));
  const groups = GROUPS.map((group) => ({ ...group, lines: group.lines.filter(matches) }))
    .filter(({ lines }) => lines.length)
    .toSorted((a, b) => usable(a.at) - usable(b.at));
  return (
    <aside className="shortcuts" aria-label={tr("快捷键", "Keyboard shortcuts")}>
      <header>
        <label className="search">
          <Search />
          <input
            ref={field}
            type="search"
            aria-label={tr("查找快捷键", "Find shortcuts")}
            placeholder={tr("快捷键", "Keyboard shortcuts")}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <IconButton label={tr("关闭", "Close")} onClick={closeAside}>
          <X />
        </IconButton>
      </header>
      {groups.map(({ name, lines }) => (
        <section key={name}>
          <h3>{name}</h3>
          <dl>
            {lines.map(([keys, label]) => (
              <div key={`${keys} ${label}`}>
                <dt>{label}</dt>
                <dd>
                  {keys.flatMap((key) =>
                    keyText(key)
                      .split(" ")
                      .map((part) => <kbd key={`${key} ${part}`}>{part}</kbd>),
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </aside>
  );
}

export const toggleShortcuts = () => toggleAside(<Shortcuts />);
