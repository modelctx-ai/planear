import { Box, FileText, Layers, MessageSquare, Paperclip, UsersRound } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { useRead } from "../lib/api.ts";
import { innerPath, linkTarget } from "../lib/links.ts";

/** 用户写的链接。站内的不整页刷新，直接粘贴的站内网址显示所指对象的名称。 */
export function TextLink({
  href,
  children,
  bare = false,
  ...rest
}: {
  href: string;
  children: ReactNode;
  /** 正文里只写了网址，没有另写文字。 */
  bare?: boolean;
  className?: string | undefined;
  title?: string;
}) {
  const path = innerPath(href);
  if (path === null) {
    const file = href.startsWith("/files/");
    return (
      <a {...rest} href={href} target="_blank" rel="noreferrer">
        {file && <Paperclip />}
        {children}
      </a>
    );
  }
  const content = bare ? <Target path={path} /> : children;
  return linkTarget() === "tab" ? (
    <a {...rest} href={path} target="_blank" rel="noopener">
      {content}
    </a>
  ) : (
    <Link {...rest} href={path}>
      {content}
    </Link>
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
