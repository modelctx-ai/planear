import { Box, FileText, Layers, MessageSquare, Paperclip, UsersRound } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import type { LinkItem } from "../../../src/contract/index.ts";
import { type LinkTarget, readLink } from "../../../src/contract/link-target.ts";
import { useLinkTitle, useRead } from "../lib/api.ts";
import { innerPath, linkTarget, sameUrl } from "../lib/links.ts";
import { kindName, PlatformIcon } from "../ui/platforms.tsx";

interface Props {
  href: string;
  children: ReactNode;
  /** 只写了网址，没有另写文字。 */
  bare?: boolean;
  /** 认不出平台的外部链接用的图标。 */
  icon?: ReactNode;
}

/** 用户写的链接。站内的不整页刷新，外部的总在新标签页打开。 */
export function TextLink({
  className,
  title,
  ...content
}: Props & { className?: string | undefined; title?: string }) {
  const { href } = content;
  const path = innerPath(href);
  const children = <LinkContent {...content} />;
  if (path !== null && linkTarget() === "here")
    return (
      <Link className={className} title={title} href={path}>
        {children}
      </Link>
    );
  // 文字换成了标题，网址留在提示里。
  const hint = title ?? (path === null && readLink(href) ? href : undefined);
  return (
    <a
      className={className}
      title={hint}
      href={path ?? href}
      target="_blank"
      rel={path === null ? "noreferrer" : "noopener"}
    >
      {children}
    </a>
  );
}

/** 图标与文字。只写了网址的显示所指内容的名称，另写了文字的用原文作标题。 */
export function LinkContent({ href, children, bare = false, icon }: Props) {
  const path = innerPath(href);
  if (path !== null) return bare ? <Target path={path} /> : children;
  const target = readLink(href);
  if (target && bare) return <External href={href} target={target} />;
  if (target)
    return (
      <Labelled icon={<PlatformIcon {...target} />}>
        {typeof children === "string" ? titled(target, children) : children}
      </Labelled>
    );
  const shown = href.startsWith("/files/") ? <Paperclip /> : icon;
  return shown ? <Labelled icon={shown}>{children}</Labelled> : children;
}

/** 另写了文字的补上类型和编号，文字里已有的不重复，如「PR #41」。仓库名不必说明是仓库。 */
function titled({ platform, kind, ref }: LinkTarget, text: string): string {
  const type = kindName(platform, kind);
  if (kind === "repository" || text.toLowerCase().includes(type.toLowerCase())) return text;
  return `${type}: ${ref && !text.includes(ref) ? `${ref} ` : ""}${text}`;
}

/** 类型、编号与标题，如「issue: #23 标题」。没有标题时编号前写明仓库。 */
function External({ href, target }: { href: string; target: LinkTarget }) {
  const { platform, kind, ref, scope } = target;
  const title = useLinkTitle(href) ?? target.title;
  const code = platform === "github" || platform === "gitlab";
  const place = title || !code ? "" : scope.replace(/^(orgs|users|groups)\//, "");
  const name = [`${place}${ref ?? ""}`, title].filter(Boolean).join(" ");
  const type = kindName(platform, kind);
  return (
    <Labelled icon={<PlatformIcon {...target} />}>{name ? `${type}: ${name}` : type}</Labelled>
  );
}

/** 图标与第一个字连在一起，换行时不分开。 */
function Labelled({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  const [first = "", ...rest] = typeof children === "string" ? children : "";
  return (
    <>
      <span className="lead">
        {icon}
        {first}
      </span>
      {first ? rest.join("") : children}
    </>
  );
}

/** 附在任务、项目和交付上的链接。标题只是网址或域名时，等于没有另写。 */
export function ItemLink({
  link: { title, url },
  ...rest
}: {
  link: LinkItem;
  className?: string;
  icon?: ReactNode;
}) {
  return (
    <TextLink
      {...rest}
      href={url}
      title={url}
      bare={sameUrl(title, url) || title === new URL(url).host}
    >
      {title}
    </TextLink>
  );
}

/** 路径对应的图标与名称。读不到时显示路径。 */
function Target({ path }: { path: string }) {
  const [, kind = "", key = "", sub, id] = (path.split(/[?#]/)[0] ?? "")
    .split("/")
    .map(decodeURIComponent);
  if (kind === "issue" && key) return key;
  if (kind === "document" && key) return <DocumentName id={key} path={path} />;
  if (kind === "view" && key) return <ViewName id={key} path={path} />;
  if (kind === "project" && sub === "discussions" && id)
    return <DiscussionName id={id} path={path} />;
  if (kind === "project" && key) return <ProjectName id={key} path={path} />;
  if (kind === "team" && key) return <TeamName id={key} path={path} />;
  if (kind === "member" && key) return <MemberName id={key} path={path} />;
  return path;
}

interface Named {
  id: string;
  path: string;
}
const DocumentName = ({ id, path }: Named) => (
  <>
    <FileText />
    {useRead("document.get", { document: id }).data?.title ?? path}
  </>
);
const ViewName = ({ id, path }: Named) => (
  <>
    <Layers />
    {useRead("view.get", { view: id }).data?.name ?? path}
  </>
);
const DiscussionName = ({ id, path }: Named) => (
  <>
    <MessageSquare />
    {useRead("discussion.get", { discussion: id, limit: 1 }).data?.discussion.title ?? path}
  </>
);
const ProjectName = ({ id, path }: Named) => (
  <>
    <Box />
    {useRead("project.list", {}).data?.find((p) => p.key === id)?.name ?? path}
  </>
);
const TeamName = ({ id, path }: Named) => (
  <>
    <UsersRound />
    {useRead("team.list", {}).data?.find((t) => t.key === id)?.name ?? path}
  </>
);
const MemberName = ({ id, path }: Named) => {
  const member = useRead("member.list", {}).data?.find((m) => m.handle === id);
  return member ? `@${member.name}` : path;
};
