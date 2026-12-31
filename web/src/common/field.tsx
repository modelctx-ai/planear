import Combobox from "@github/combobox-nav";
import { InputRange } from "dom-input-range";
import { FileText } from "lucide-react";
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
import { tr } from "../lib/i18n.ts";
import { Avatar } from "../ui/bits.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { placeBy } from "../ui/overlay.tsx";
import { uploads } from "./uploads.tsx";

/** @ 之前的规则与服务端识别提及一致，见 src/core/ops/shared/scan.ts。之后可以是名称、中文或编号。 */
const TRIGGER = /(?<![\w@./-])@([^\s@]*)$/;

interface Trigger {
  field: HTMLTextAreaElement;
  /** @ 的位置。 */
  start: number;
  query: string;
}
function triggerIn(field: HTMLTextAreaElement): Trigger | null {
  const { selectionStart: caret, selectionEnd, value } = field;
  const found = caret === selectionEnd ? TRIGGER.exec(value.slice(0, caret)) : null;
  return found && { field, start: found.index, query: found[1] ?? "" };
}

/** 写 Markdown 的输入框：可粘贴或拖入文件，输入 @ 选择成员、项目、任务和文档。 */
export function MarkdownField({ onBlur, ...props }: ComponentProps<"textarea">) {
  const [at, setAt] = useState<Trigger | null>(null);
  /** 按过 Esc 的那个 @ 不再打开。 */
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
        onInput={(event) => {
          // 输入法选词期间的拼音不用来查找。
          if (!event.nativeEvent.isComposing) follow(event.currentTarget);
        }}
        onCompositionEnd={(event) => follow(event.currentTarget)}
        onSelect={(event) => {
          if (at && triggerIn(event.currentTarget)?.start !== at.start) setAt(null);
        }}
        onBlur={(event) => {
          setAt(null);
          onBlur?.(event);
        }}
      />
      {at && (
        <Candidates
          {...at}
          dismiss={() => {
            dismissed.current = at.start;
            setAt(null);
          }}
        />
      )}
    </>
  );
}

interface Candidate {
  key: string;
  icon: ReactNode;
  label: string;
  /** 选中后写进正文的文字。 */
  text: string;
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

/** 标题含有该文字的任务与文档；还没输入时给最近更新的。 */
async function searchTexts(query: string): Promise<Candidate[]> {
  if (!query) {
    const [issues, documents] = await Promise.all([
      read("issue.list", { sort: [{ field: "updated", direction: "desc" }], limit: 4 }),
      read("document.list", { limit: 3 }),
    ]);
    return [...issues.items.map(issueCandidate), ...documents.items.map(documentCandidate)];
  }
  const [exact, hits] = await Promise.all([
    /^[a-z][a-z0-9]*-\d+$/i.test(query)
      ? read("issue.list", { filter: { field: "text", op: "matches", value: query }, limit: 1 })
      : null,
    read("search", { query: query.slice(0, 200), kinds: ["issue", "document"], limit: 40 }),
  ]);
  const titled = hits.filter((hit) => hit.title.toLowerCase().includes(query.toLowerCase()));
  const issues = [...(exact?.items ?? []), ...titled.flatMap((hit) => hit.issue ?? [])];
  return [
    ...issues.slice(0, 5).map(issueCandidate),
    ...titled
      .filter((hit) => hit.kind === "document")
      .slice(0, 4)
      .map(documentCandidate),
  ];
}

function useCandidates(query: string): Candidate[] {
  const { data: members } = useRead("member.list", {});
  const { data: projects } = useRead("project.list", {});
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
      // 新结果到达前，上一次的先按现在的文字筛一遍。
      ...found.filter((c) => has(c.label)),
    ];
  }, [members, projects, found, query]);
}

/** 贴着 @ 的候选。焦点留在输入框，键盘与无障碍属性由 combobox-nav 处理。 */
function Candidates({ field, start, query, dismiss }: Trigger & { dismiss: () => void }) {
  const items = useCandidates(query);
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
      const end = start + 1 + query.length;
      field.setSelectionRange(start, end);
      // 这样写入可以撤销，也会触发 input 事件。
      document.execCommand("insertText", false, `${itemOf(event).text} `);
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
      aria-label={tr("提及或引用", "Mention or link")}
      // 点选时输入框不失去焦点。
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
    >
      {items.map((item, index) => (
        // biome-ignore lint/a11y/useFocusableInteractive: 焦点留在输入框，由 aria-activedescendant 指示
        <div key={item.key} id={`${id}-${index}`} role="option" className="option">
          <span className="option-icon">{item.icon}</span>
          <span className="grow truncate">{item.label}</span>
        </div>
      ))}
    </div>
  );
}
