import { Paperclip } from "lucide-react";
import { useMemo } from "react";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "wouter";
import { useRead } from "../lib/api.ts";

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
}

/** 正文中的 Issue 编号变成链接。只认已有项目的短码，UTF-8 这类文字不受影响。 */
const linkIssues = (keys: ReadonlySet<string>) => () => (tree: MdNode) => {
  const visit = (node: MdNode) => {
    if (!node.children || node.type === "link") return;
    node.children = node.children.flatMap((child) => {
      if (child.type !== "text" || !child.value) {
        visit(child);
        return [child];
      }
      return child.value.split(/(\b[A-Z][A-Z0-9]{0,9}-\d+\b)/).flatMap((value, index) => {
        if (!value) return [];
        const text = { type: "text", value };
        const linked = index % 2 === 1 && keys.has(value.slice(0, value.lastIndexOf("-")));
        return [linked ? { type: "link", url: `/issue/${value}`, children: [text] } : text];
      });
    });
  };
  visit(tree);
};

const components: Components = {
  a: ({ href = "", children }) =>
    href.startsWith("/issue/") ? (
      <Link href={href}>{children}</Link>
    ) : (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        {...(href.startsWith("/files/") && { className: "file" })}
      >
        {href.startsWith("/files/") && <Paperclip />}
        {children}
      </a>
    ),
  /** 点开看原图。上传完成前没有地址，只显示文字。 */
  img: ({ src, alt }) =>
    src ? (
      <a href={String(src)} target="_blank" rel="noreferrer">
        <img src={String(src)} alt={alt ?? ""} loading="lazy" />
      </a>
    ) : (
      <span className="muted">{alt}</span>
    ),
};

export function Markdown({ text }: { text: string }) {
  const { data: projects } = useRead("project.list", {});
  const plugins = useMemo(
    () => [remarkGfm, linkIssues(new Set(projects?.map((p) => p.key)))],
    [projects],
  );
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
