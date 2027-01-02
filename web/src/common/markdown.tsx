import { Copy, Link2 } from "lucide-react";
import type { Blockquote, Link, Nodes, Parents, Root, RootContent, Text } from "mdast";
import { findAndReplace } from "mdast-util-find-and-replace";
import {
  createContext,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import type { Components, ExtraProps, Options } from "react-markdown";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import {
  type BodyLink,
  BREAK,
  linksIn,
  nodesIn,
  parseLinks,
} from "../../../src/contract/body-links.ts";
import { INNER, readInner } from "../../../src/contract/inner-links.ts";
import { IDENTIFIER, MENTION } from "../../../src/contract/scan.ts";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { localUrl, sameUrl, useAddresses } from "../lib/links.ts";
import { IconButton } from "../ui/controls.tsx";
import { later } from "../ui/later.tsx";
import { copy } from "../ui/overlay.tsx";
import { Checkbox, Checklist, ListItem, type TextPlace, useChecklist } from "./checklist.tsx";
import { LinkEditor } from "./link-editor.tsx";
import { LinkContent, TextLink } from "./links.tsx";

/** 图表库较大，正文里有图时才加载。 */
const Diagram = later(() => import("./diagram.tsx"));

/**
 * Agent 常照 MCP 的写法引用，如 document://doc_… 或只写 fil_…，都指到对应的页面。
 * 只写了地址的显示所指内容的名称，单独放在行内代码里的也一样。
 */
const linkInner = (keys: ReadonlySet<string>) => () => (tree: Root) => {
  const pathOf = (value: string) => {
    const inner = readInner(value);
    return inner && (!inner.project || keys.has(inner.project)) ? inner.path : null;
  };
  const found = new Set<Nodes>();
  const linkTo = (path: string): Link => {
    const link: Link = { type: "link", url: path, children: [text(path)] };
    found.add(link);
    return link;
  };
  const visit = (parent: Parents) => {
    parent.children.forEach((node, i) => {
      if (node.type === "inlineCode" && parent.type !== "link") {
        const path = node.value.startsWith("/") ? null : pathOf(node.value);
        if (path) parent.children[i] = linkTo(path);
        return;
      }
      if (node.type === "link" || node.type === "image" || node.type === "definition")
        node.url = readInner(node.url)?.path ?? node.url;
      if (node.type === "link") {
        const [label, ...others] = node.children;
        // 文字也只是地址的，等于没有另写。
        if (
          label &&
          !others.length &&
          "value" in label &&
          readInner(label.value)?.path === node.url
        )
          node.children = [text(node.url)];
      } else if ("children" in node) visit(node);
    });
  };
  visit(tree);
  findAndReplace(
    tree,
    [
      INNER,
      (value: string) => {
        const path = pathOf(value);
        return path !== null && linkTo(path);
      },
    ],
    { ignore: ["link", "linkReference"] },
  );
  // 前面已写了《标题》的，标题本身成为链接，不再重复一遍。
  for (const parent of nodesIn(tree)) {
    if (!("children" in parent)) continue;
    parent.children.forEach((node, i) => {
      const before = parent.children[i - 1];
      if (node.type !== "link" || !found.has(node) || before?.type !== "text") return;
      const title = /《[^《》]+》(?=\s*$)/.exec(before.value);
      if (!title) return;
      before.value = before.value.slice(0, title.index);
      node.children = [text(title[0])];
    });
  }
};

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
              url: `/issues/${value}`,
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

const OPENING = /^<details( open)?>\s*(?:<summary>([^<]*)<\/summary>)?\s*/;
const CLOSING = /\s*<\/details>\s*$/;

/** `<details>` 显示成可展开的一段，其余 HTML 仍只当文字。 */
const foldDetails = () => (tree: Root) => {
  const visit = (parent: Parents) => {
    const open: { parent: Parents; children: RootContent[] }[] = [];
    let children: RootContent[] = [];
    for (const node of parent.children as RootContent[]) {
      if ("children" in node) visit(node);
      const html = node.type === "html" ? node.value : "";
      const start = OPENING.exec(html);
      const ends = CLOSING.test(html) && (start || open.length);
      if (start) {
        const summary = start[2]?.trim() || tr("详情", "Details");
        const details: Blockquote = {
          type: "blockquote",
          data: { hName: "details", hProperties: start[1] ? { open: true } : {} },
          children: [{ type: "paragraph", data: { hName: "summary" }, children: [text(summary)] }],
        };
        open.push({ parent: details, children });
        children = details.children;
        const rest = html.slice(start[0].length).replace(CLOSING, "");
        if (rest) children.push({ type: "paragraph", children: [text(rest)] });
      }
      if (ends) {
        const closed = open.pop();
        if (!closed) continue;
        closed.children.push(closed.parent as RootContent);
        children = closed.children;
      } else if (!start) children.push(node);
    }
    // 没有写结尾的，到正文末尾为止。
    while (open.length) {
      const closed = open.pop() as (typeof open)[number];
      closed.children.push(closed.parent as RootContent);
      children = closed.children;
    }
    parent.children = children as typeof parent.children;
  };
  visit(tree);
};
const text = (value: string): Text => ({ type: "text", value });

/** 网址在中文标点前结束，见 parseLinks。 */
function endLinks(this: { parse: (text: string) => unknown }) {
  return (tree: Root, file: unknown) => {
    const parse = (text: string) => this.parse(text) as Root;
    const { tree: result, original } = parseLinks(String(file), parse, tree);
    if (result === tree) return tree;
    for (const { position } of nodesIn(result))
      if (position) position.start.offset = original(position.start.offset ?? 0);
    findAndReplace(result, [BREAK, ""]);
    return result;
  };
}

const textOf = (node: ExtraProps["node"] | undefined): string =>
  node?.children
    .map((child) =>
      child.type === "text" ? child.value : child.type === "element" ? textOf(child) : "",
    )
    .join("") ?? "";

const BodyLinks = createContext<{ place: TextPlace; links: BodyLink[] } | null>(null);

/** 正文里写出来的链接可以直接改。编号和 @成员 不是写出来的，图片没有文字可改。 */
function BodyLinkEditor({ node, children }: ExtraProps & { children: ReactNode }) {
  const body = useContext(BodyLinks);
  const link = body?.links.find(({ start }) => start === node?.position?.start.offset);
  if (!body || !link || link.text === "") return children;
  const { source, nth, url, text } = link;
  return (
    <LinkEditor
      url={url}
      text={text === null || sameUrl(text, url) ? "" : text}
      save={(change) => write("text.edit_link", { ...body.place, link: source, nth, ...change })}
      removable
    >
      {children}
    </LinkEditor>
  );
}

/** 不安全的地址已被清空；相对路径多半是代码仓库里的文件，在这里打不开。 */
const opens = (href: string) => href.startsWith("/") || URL.canParse(href);

/** 文档的标题可以单独给出链接，打开时停在那一节。 */
const Sections = createContext(false);
const headingOf = (Tag: "h1" | "h2" | "h3") =>
  function Heading({ node, children }: ExtraProps & { children?: ReactNode }) {
    const box = useRef<HTMLHeadingElement>(null);
    const linked = useContext(Sections);
    const id = textOf(node).trim().replace(/\s+/g, "-");
    useEffect(() => {
      if (linked && id && decodeURIComponent(location.hash.slice(1)) === id)
        box.current?.scrollIntoView({ block: "start" });
    }, [linked, id]);
    return (
      <Tag ref={box}>
        {children}
        {linked && (
          <IconButton
            label={tr("复制到这一节的链接", "Copy link to this section")}
            onClick={(event) => {
              event.stopPropagation();
              void copy(`${location.origin}${location.pathname}#${encodeURIComponent(id)}`);
            }}
          >
            <Link2 />
          </IconButton>
        )}
      </Tag>
    );
  };

/** 点开看原图。上传完成前没有地址，只显示文字。 */
function BodyImage({ src, alt = "" }: { src?: unknown; alt?: string | undefined }) {
  useAddresses();
  if (!src) return <span className="muted">{alt}</span>;
  const url = localUrl(String(src));
  return (
    <a href={url} target="_blank" rel="noreferrer" className="image">
      <img src={url} alt={alt} loading="lazy" />
    </a>
  );
}

const components: Components = {
  h1: headingOf("h1"),
  h2: headingOf("h2"),
  h3: headingOf("h3"),
  a: ({ node, href = "", children, className }) => {
    // 脚注在本页内跳转。
    if (href.startsWith("#")) return <a href={href}>{children}</a>;
    if (!opens(href)) return <span title={href}>{children}</span>;
    return (
      <BodyLinkEditor node={node}>
        <TextLink href={href} bare={sameUrl(textOf(node), href)} className={className}>
          {children}
        </TextLink>
      </BodyLinkEditor>
    );
  },
  img: BodyImage,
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

/** 放在按钮里时，链接只显示内容，不能点。 */
const PLAIN: Components = {
  a: ({ node, href = "", children }) =>
    opens(href) ? (
      <LinkContent href={href} bare={sameUrl(textOf(node), href)}>
        {children}
      </LinkContent>
    ) : (
      children
    ),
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
  return useMemo(() => {
    // 两份名单到齐后一起变成链接，点击途中不会换成别的链接。
    const ready = projects && members;
    const keys = new Set(ready && projects.map((p) => p.key));
    const names = new Map(ready && members.map((m) => [m.handle.toLowerCase(), m.name]));
    return [linkInner(keys), linkReferences(keys, names)];
  }, [projects, members]);
}

const REHYPE: Options["rehypePlugins"] = [[rehypeHighlight, { plainText: ["mermaid"] }]];

/** place 指出正文属于哪里，给出时清单可勾选，链接可修改。 */
export function Markdown({ text, place }: { text: string; place?: TextPlace | undefined }) {
  const references = useReferences();
  const plugins = useMemo(
    () => [remarkGfm, remarkBreaks, endLinks, foldDetails, ...references],
    [references],
  );
  const { shown, list } = useChecklist(text, place);
  const links = useMemo(() => place && { place, links: linksIn(text) }, [text, place]);
  return (
    <div className="markdown">
      <Sections value={place?.target.startsWith("doc_") ?? false}>
        <BodyLinks value={links ?? null}>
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
        </BodyLinks>
      </Sections>
    </div>
  );
}

const INLINE = ["strong", "em", "del", "code", "a"];

/** 列表、按钮和记录中的一行，只留加粗、代码等行内格式。放在按钮里时不要链接。 */
export function MarkdownLine({ text, links = false }: { text: string; links?: boolean }) {
  const references = useReferences();
  const plugins = useMemo(() => [remarkGfm, endLinks, ...references], [references]);
  return (
    <span className="markdown-line">
      <ReactMarkdown
        remarkPlugins={plugins}
        components={links ? components : PLAIN}
        allowedElements={INLINE}
        unwrapDisallowed
      >
        {text}
      </ReactMarkdown>
    </span>
  );
}
