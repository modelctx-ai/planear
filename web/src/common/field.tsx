import Combobox from "@github/combobox-nav";
import { InputRange } from "dom-input-range";
import { FileText, Waypoints } from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { IssueRef } from "../../../src/contract/index.ts";
import { read, useRead } from "../lib/api.ts";
import { issuesNumbered } from "../lib/find-issues.ts";
import { tr } from "../lib/i18n.ts";
import { Avatar } from "../ui/bits.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { placeBy } from "../ui/overlay.tsx";
import { FormatBar, formatKey } from "./format-bar.tsx";
import { insertionsFor } from "./insertions.tsx";
import { uploads } from "./uploads.tsx";

/**
 * @ 之前的规则与服务端识别提及一致，见 src/contract/scan.ts。之后可以是名称、中文或编号。
 * / 只在行首或空白之后，网址和路径里的不算。
 */
const TRIGGER = /(?<![\w@./-])(@)([^\s@]*)$|(?<=^|\s)(\/)([^\s/]*)$/;

interface Trigger {
  field: HTMLTextAreaElement;
  mark: "@" | "/";
  /** 记号的位置。 */
  start: number;
  query: string;
}
function triggerIn(field: HTMLTextAreaElement): Trigger | null {
  const { selectionStart: caret, selectionEnd, value } = field;
  const found = caret === selectionEnd ? TRIGGER.exec(value.slice(0, caret)) : null;
  if (!found) return null;
  const at = found[1] !== undefined;
  const query = (at ? found[2] : found[4]) ?? "";
  return { field, mark: at ? "@" : "/", start: found.index, query };
}

/**
 * 写 Markdown 的输入框，行为见 docs/ui/editor.md：快捷键和选中后的工具条改格式，列表自动续写，
 * 可粘贴或拖入文件，输入 @ 引用，输入 / 插入。
 */
export function MarkdownField({
  onBlur,
  onKeyDown,
  ...props
}: Omit<ComponentProps<"textarea">, "onSelect" | "onInput">) {
  const [at, setAt] = useState<Trigger | null>(null);
  const [selecting, setSelecting] = useState<HTMLTextAreaElement | null>(null);
  /** 按过 Esc 的那个记号不再打开。 */
  const dismissed = useRef<number | null>(null);
  const follow = (field: HTMLTextAreaElement) => {
    const trigger = triggerIn(field);
    if (trigger?.start !== dismissed.current) dismissed.current = null;
    setAt(dismissed.current === null ? trigger : null);
  };
  return (
    <>
      <textarea
        {...props}
        {...uploads}
        onKeyDown={(event) => {
          // 已处理的键不再传给页面，否则 ⌘K 会同时打开命令菜单。
          if (formatKey(event.nativeEvent)) {
            event.preventDefault();
            event.stopPropagation();
          } else onKeyDown?.(event);
        }}
        onInput={(event) => {
          // 输入法选词期间的拼音不用来查找。
          if (!event.nativeEvent.isComposing) follow(event.currentTarget);
        }}
        onCompositionEnd={(event) => follow(event.currentTarget)}
        onSelect={({ currentTarget: field }) => {
          if (at && triggerIn(field)?.start !== at.start) setAt(null);
          setSelecting(field.selectionStart < field.selectionEnd ? field : null);
        }}
        onBlur={(event) => {
          setAt(null);
          setSelecting(null);
          onBlur?.(event);
        }}
      />
      {at?.mark === "@" && <Mentions {...at} dismiss={dismissAt} />}
      {at?.mark === "/" && <Insertions {...at} dismiss={dismissAt} />}
      {selecting && <FormatBar field={selecting} />}
    </>
  );

  function dismissAt() {
    if (at) dismissed.current = at.start;
    setAt(null);
  }
}

interface Candidate {
  key: string;
  icon: ReactNode;
  label: string;
  /** 写法，排在右侧。 */
  hint?: string;
  /** 选中后写进正文的文字。 */
  text?: string;
  /** 不只是写进一段文字的，记号去掉后执行。 */
  run?: (field: HTMLTextAreaElement) => void;
}

const link = (name: string, path: string) => `[${name.replaceAll(/[\\[\]]/g, "\\$&")}](${path})`;

const issueCandidate = ({ id, identifier, title, phase }: IssueRef): Candidate => ({
  key: id,
  icon: <PhaseIcon phase={phase} />,
  label: `${identifier} ${title}`,
  text: identifier,
});
const documentCandidate = ({ id, title }: { id: string; title: string }): Candidate => ({
  key: id,
  icon: <FileText />,
  label: title,
  text: link(title, `/document/${id}`),
});

const nodeCandidate = ({ id, title }: { id: string; title: string }): Candidate => ({
  key: id,
  icon: <Waypoints />,
  label: title,
  text: link(title, `/node/${id}`),
});

/** 标题含有该文字的任务、文档与图谱节点；还没输入时给最近更新的任务与文档。 */
async function searchTexts(query: string): Promise<Candidate[]> {
  if (!query) {
    const [issues, documents] = await Promise.all([
      read("issue.list", { sort: [{ field: "updated", direction: "desc" }], limit: 4 }),
      read("document.list", { limit: 3 }),
    ]);
    return [...issues.items.map(issueCandidate), ...documents.items.map(documentCandidate)];
  }
  const [numbered, hits] = await Promise.all([
    issuesNumbered(query),
    read("search", {
      query: query.slice(0, 200),
      kinds: ["issue", "document", "graph_node"],
      limit: 40,
    }),
  ]);
  const titled = hits.filter((hit) => hit.title.toLowerCase().includes(query.toLowerCase()));
  const ids = new Set(numbered.map(({ id }) => id));
  const issues = [
    ...numbered,
    ...titled.flatMap((hit) => (hit.issue && !ids.has(hit.issue.id) ? hit.issue : [])),
  ];
  return [
    ...issues.slice(0, 5).map(issueCandidate),
    ...titled
      .filter((hit) => hit.kind === "document")
      .slice(0, 4)
      .map(documentCandidate),
    ...titled
      .filter((hit) => hit.kind === "graph_node")
      .slice(0, 4)
      .map(nodeCandidate),
  ];
}

function useCandidates(query: string): Candidate[] {
  const { data: members } = useRead("member.list", {});
  const { data: projects } = useRead("project.list", {});
  const { data: graphs } = useRead("graph.list", {});
  const [found, setFound] = useState<Candidate[]>([]);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(
      async () => {
        const results = await searchTexts(query).catch(() => []);
        if (current) setFound(results);
      },
      query ? 120 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query]);
  return useMemo(() => {
    const has = (...words: string[]) =>
      words.some((word) => word.toLowerCase().includes(query.toLowerCase()));
    return [
      ...(members ?? [])
        .filter((m) => !m.disabled && has(m.handle, m.name))
        .slice(0, 6)
        .map((m) => ({
          key: m.id,
          icon: <Avatar member={m} />,
          label: m.name,
          text: `@${m.handle}`,
        })),
      ...(projects ?? [])
        .filter((p) => has(p.key, p.name))
        .slice(0, 4)
        .map((p) => ({
          key: p.id,
          icon: <ObjectIcon kind="project" of={p} />,
          label: p.name,
          text: link(p.name, `/project/${p.key}`),
        })),
      ...(graphs ?? [])
        .filter((g) => has(g.name))
        .slice(0, 4)
        .map((g) => ({
          key: g.id,
          icon: <Waypoints />,
          label: g.name,
          text: link(g.name, `/graph/${g.id}`),
        })),
      // 新结果到达前，上一次的先按现在的文字筛一遍。
      ...found.filter((c) => has(c.label, c.label.replace("-", ""))),
    ];
  }, [members, projects, graphs, found, query]);
}

type Asking = Trigger & { dismiss: () => void };

const Mentions = (at: Asking) => (
  <Candidates {...at} label={tr("提及或引用", "Mention or link")} items={useCandidates(at.query)} />
);
const Insertions = (at: Asking) => {
  const items = useMemo(() => insertionsFor(at.query), [at.query]);
  return <Candidates {...at} label={tr("插入", "Insert")} items={items} />;
};

/** 贴着记号的候选。焦点留在输入框，键盘与无障碍属性由 combobox-nav 处理。 */
function Candidates({
  field,
  start,
  query,
  dismiss,
  label,
  items,
}: Asking & { label: string; items: Candidate[] }) {
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const latest = useRef(dismiss);
  latest.current = dismiss;
  /** 后到的候选不改变已移到的位置。 */
  const active = useRef({ query, key: "" });
  if (active.current.query !== query) active.current = { query, key: "" };

  useLayoutEffect(() => {
    const list = box.current;
    if (!list || !items.length) return;
    if (!list.matches(":popover-open")) list.showPopover();
    const place = () =>
      placeBy(list, new InputRange(field, start, start + 1).getBoundingClientRect());
    place();

    const itemOf = (event: Event) =>
      items[[...list.children].indexOf(event.target as Element)] as Candidate;
    const select = (event: Event) => {
      active.current.key = itemOf(event).key;
    };
    const commit = (event: Event) => {
      const { text, run } = itemOf(event);
      field.setSelectionRange(start, start + 1 + query.length);
      // 这样写入可以撤销，也会触发 input 事件。
      if (text !== undefined) document.execCommand("insertText", false, `${text} `);
      else document.execCommand("delete");
      run?.(field);
    };
    const keydown = (event: KeyboardEvent) => {
      // 输入法用回车和方向键选词。Safari 在选词结束后才发出这次按键，只能从 229 认出。
      if (event.isComposing || event.keyCode === 229) event.stopImmediatePropagation();
      else if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        latest.current();
      }
    };
    list.addEventListener("combobox-select", select);
    list.addEventListener("combobox-commit", commit);
    field.addEventListener("keydown", keydown, true);
    addEventListener("scroll", place, true);
    addEventListener("resize", place);
    const combobox = new Combobox(field, list);
    combobox.start();
    const { key } = active.current;
    for (
      let i = Math.max(
        0,
        items.findIndex((item) => item.key === key),
      );
      i >= 0;
      i--
    ) {
      combobox.navigate(1);
    }
    return () => {
      combobox.destroy();
      list.removeEventListener("combobox-select", select);
      list.removeEventListener("combobox-commit", commit);
      field.removeEventListener("keydown", keydown, true);
      removeEventListener("scroll", place, true);
      removeEventListener("resize", place);
    };
  }, [field, start, query, items]);

  if (!items.length) return null;
  return (
    <div
      ref={box}
      id={id}
      popover="manual"
      className="candidates"
      role="listbox"
      aria-label={label}
      // 点选时输入框不失去焦点。
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
    >
      {items.map((item, index) => (
        // biome-ignore lint/a11y/useFocusableInteractive: 焦点留在输入框，由 aria-activedescendant 指示
        <div key={item.key} id={`${id}-${index}`} role="option" className="option">
          <span className="option-icon">{item.icon}</span>
          <span className="grow truncate">{item.label}</span>
          {item.hint && <kbd>{item.hint}</kbd>}
        </div>
      ))}
    </div>
  );
}
