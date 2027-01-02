import {
  Box,
  FileText,
  Layers,
  MessageSquare,
  Paperclip,
  UsersRound,
  Waypoints,
} from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { Link } from "wouter";
import type { LinkItem } from "../../../src/contract/index.ts";
import { type LinkTarget, readLink } from "../../../src/contract/link-target.ts";
import { useLinkTitle, useRead } from "../lib/api.ts";
import { fileAt, innerPath, linkTarget, localUrl, sameUrl, useAddresses } from "../lib/links.ts";
import { issueAt } from "../lib/paths.ts";
import { openTab } from "../lib/tabs.ts";
import { kindName, PlatformIcon } from "../ui/platforms.tsx";

interface Props {
  href: string;
  children: ReactNode;
  /** 只写了网址，没有另写文字。 */
  bare?: boolean;
  /** 认不出平台的外部链接用的图标。 */
  icon?: ReactNode;
}

/** 工具条里已有网址，不再用系统的提示显示一遍。 */
export const ShowsUrl = createContext(false);

/** 用户写的链接。站内的不整页刷新，外部的总在浏览器的新标签页打开。 */
export function TextLink({
  className,
  title,
  ...content
}: Props & { className?: string | undefined; title?: string }) {
  const { href } = content;
  useAddresses();
  const path = innerPath(href);
  const children = <LinkContent {...content} />;
  // 文字换成了标题，网址留在提示里。
  const known = title ?? (readLink(href) ? href : undefined);
  const hint = useContext(ShowsUrl) ? undefined : known;
  if (path !== null)
    return (
      <Link
        className={className}
        title={title}
        href={path}
        onClick={(event) => {
          if (linkTarget() === "here") return;
          event.preventDefault();
          openTab(path);
        }}
      >
        {children}
      </Link>
    );
  return (
    <a className={className} title={hint} href={localUrl(href)} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

/** 图标与文字。只写了网址的显示所指内容的名称，另写了文字的原样显示，只加图标。 */
export function LinkContent({ href, children, bare = false, icon }: Props) {
  useAddresses();
  const path = innerPath(href);
  if (path !== null) return bare ? <Target path={path} /> : children;
  const target = readLink(href);
  if (target && bare) return <External href={href} target={target} />;
  const file = fileAt(href);
  if (file && bare) return <FileName id={file} path={href} />;
  const shown = target ? <PlatformIcon {...target} /> : file ? <Paperclip /> : icon;
  return shown ? <Labelled icon={shown}>{children}</Labelled> : children;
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

/** 标题只是网址或域名时，等于没有另写。 */
export const isUntitled = ({ title, url }: LinkItem) =>
  sameUrl(title, url) || title === new URL(url).host;
/** 不填标题时以网址为题，显示时换成那边的标题；认不出平台的用域名。 */
export const titleOr = (title: string, url: string) =>
  title || (readLink(url) ? url : new URL(url).host);

/** 附在任务、项目和交付上的链接。 */
export function ItemLink({
  link,
  ...rest
}: {
  link: LinkItem;
  className?: string;
  icon?: ReactNode;
}) {
  const { title, url } = link;
  return (
    <TextLink {...rest} href={url} title={url} bare={isUntitled(link)}>
      {title}
    </TextLink>
  );
}

/** 路径对应的图标与名称。读不到时显示路径。 */
function Target({ path }: { path: string }) {
  const [, kind = "", key = "", sub, id] = (path.split(/[?#]/)[0] ?? "")
    .split("/")
    .map(decodeURIComponent);
  if (kind === "issues" && key.startsWith("iss_")) return <IssueName id={key} path={path} />;
  if (issueAt(path.split(/[?#]/)[0] ?? "")) return key;
  if (kind === "document" && key) return <DocumentName id={key} path={path} />;
  if (kind === "view" && key) return <ViewName id={key} path={path} />;
  if (kind === "graph" && key) return <GraphName id={key} path={path} />;
  if (kind === "node" && key) return <NodeName id={key} path={path} />;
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
const FileName = ({ id, path }: Named) => (
  <Labelled icon={<Paperclip />}>
    {useRead("file.get", { file: id, content: false }).data?.file.name ?? path}
  </Labelled>
);
const IssueName = ({ id, path }: Named) =>
  useRead("issue.get", { issue: id }).data?.identifier ?? path;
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
const GraphName = ({ id, path }: Named) => (
  <>
    <Waypoints />
    {useRead("graph.get", { graph: id }).data?.name ?? path}
  </>
);
const NodeName = ({ id, path }: Named) => (
  <>
    <Waypoints />
    {useRead("graph.node", { node: id }).data?.name ?? path}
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
    {useRead("project.list", {}).data?.find((p) => p.key === id || p.id === id)?.name ?? path}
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
