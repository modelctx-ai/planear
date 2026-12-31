import { Copy } from "lucide-react";
import type { Root } from "mdast";
import { findAndReplace } from "mdast-util-find-and-replace";
import { lazy, type ReactNode, Suspense, useMemo, useRef } from "react";
import type { Components, ExtraProps, Options } from "react-markdown";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { copy } from "../ui/overlay.tsx";
import { Checkbox, Checklist, type ChecklistTarget, ListItem, useChecklist } from "./checklist.tsx";
import { TextLink } from "./links.tsx";

/** 图表库较大，正文里有图时才加载。 */
const Diagram = lazy(() => import("./diagram.tsx"));

/** 与服务端识别提及和编号的规则一致，见 src/core/ops/shared/scan.ts。 */
const MENTION = /(?<![\w@./-])@([a-z0-9][a-z0-9_-]*)/gi;
const IDENTIFIER = /(?<![\w-])([A-Z][A-Z0-9]{0,9})-(\d{1,9})(?![\w-])/g;

/** 任务编号和 @成员 变成链接。只认已有的项目短码和成员，UTF-8 这类文字不受影响。 */
const linkReferences =
  (keys: ReadonlySet<string>, names: ReadonlyMap<string, string>) => () => (tree: Root) =>
    findAndReplace(
      tree,
      [
        [
          IDENTIFIER,
          (value: string, key: string) =>
            keys.has(key) && {
              type: "link",
              url: `/issue/${value}`,
              children: [{ type: "text", value }],
            },
        ],
        [
          MENTION,
          (_: string, handle: string) => {
            const name = names.get(handle.toLowerCase());
            return (
              name !== undefined && {
                type: "link",
                url: `/member/${handle.toLowerCase()}`,
                data: { hProperties: { className: ["mention"] } },
                children: [{ type: "text", value: `@${name}` }],
              }
            );
          },
        ],
      ],
      { ignore: ["link", "linkReference"] },
    );

const textOf = (node: ExtraProps["node"] | undefined): string =>
  node?.children
    .map((child) =>
      child.type === "text" ? child.value : child.type === "element" ? textOf(child) : "",
    )
    .join("") ?? "";

const components: Components = {
  a: ({ node, href = "", children, className }) => {
    // 脚注在本页内跳转。
    if (href.startsWith("#")) return <a href={href}>{children}</a>;
    // 不安全的地址已被清空；相对路径多半是代码仓库里的文件，在这里打不开。
    if (!href.startsWith("/") && !URL.canParse(href)) return <span title={href}>{children}</span>;
    return (
      <TextLink href={href} bare={textOf(node) === href} className={className}>
        {children}
      </TextLink>
    );
  },
  /** 点开看原图。上传完成前没有地址，只显示文字。 */
  img: ({ src, alt }) =>
    src ? (
      <a href={String(src)} target="_blank" rel="noreferrer" className="image">
        <img src={String(src)} alt={alt ?? ""} loading="lazy" />
      </a>
    ) : (
      <span className="muted">{alt}</span>
    ),
  li: ListItem,
  input: Checkbox,
  table: ({ children }) => (
    <div className="table-scroll">
      <table>{children}</table>
    </div>
  ),
  pre: ({ node, children }) => {
    const code = node?.children[0];
    const language = code?.type === "element" ? code.properties.className : null;
    const block = <CodeBlock>{children}</CodeBlock>;
    if (!Array.isArray(language) || !language.includes("language-mermaid")) return block;
    return (
      <Suspense fallback={block}>
        <Diagram source={textOf(node)} fallback={block} />
      </Suspense>
    );
  },
};

function CodeBlock({ children }: { children: ReactNode }) {
  const box = useRef<HTMLPreElement>(null);
  return (
    <div className="code-block">
      <pre ref={box}>{children}</pre>
      <IconButton
        label={tr("复制代码", "Copy code")}
        onClick={() => void copy(box.current?.textContent?.trimEnd() ?? "")}
      >
        <Copy />
      </IconButton>
    </div>
  );
}

function useReferences() {
  const { data: projects } = useRead("project.list", {});
  const { data: members } = useRead("member.list", {});
  return useMemo(
    () =>
      // 两份名单到齐后一起变成链接，点击途中不会换成别的链接。
      projects && members
        ? linkReferences(
            new Set(projects.map((p) => p.key)),
            new Map(members.map((m) => [m.handle.toLowerCase(), m.name])),
          )
        : linkReferences(new Set(), new Map()),
    [projects, members],
  );
}

const REHYPE: Options["rehypePlugins"] = [[rehypeHighlight, { plainText: ["mermaid"] }]];

/** checks 指出正文属于哪里，给出时清单可勾选。 */
export function Markdown({ text, checks }: { text: string; checks?: ChecklistTarget | undefined }) {
  const references = useReferences();
  const plugins = useMemo(() => [remarkGfm, remarkBreaks, references], [references]);
  const { shown, list } = useChecklist(text, checks);
  return (
    <div className="markdown">
      <Checklist value={list}>
        <ReactMarkdown
          remarkPlugins={plugins}
          rehypePlugins={REHYPE}
          remarkRehypeOptions={{ footnoteLabel: tr("脚注", "Footnotes") }}
          components={components}
        >
          {shown}
        </ReactMarkdown>
      </Checklist>
    </div>
  );
}

const INLINE = ["strong", "em", "del", "code"];

/** 列表、按钮和记录中的一行，只留加粗、代码等行内格式。放在按钮里时不要链接。 */
export function MarkdownLine({ text, links = false }: { text: string; links?: boolean }) {
  const references = useReferences();
  const plugins = useMemo(() => [remarkGfm, references], [references]);
  return (
    <span className="markdown-line">
      <ReactMarkdown
        remarkPlugins={plugins}
        components={components}
        allowedElements={links ? [...INLINE, "a"] : INLINE}
        unwrapDisallowed
      >
        {text}
      </ReactMarkdown>
    </span>
  );
}
