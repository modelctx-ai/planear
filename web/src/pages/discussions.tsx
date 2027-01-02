import { MessagesSquare, Plus } from "lucide-react";
import { Link } from "wouter";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { createDiscussion, Thread } from "../project/discussion.tsx";
import { ProjectHeader } from "../project/header.tsx";
import { Avatar, Time } from "../ui/bits.tsx";
import { Empty, Loading } from "../ui/page.tsx";

export function Discussions({
  project,
  selected,
}: {
  project: string;
  selected?: string | undefined;
}) {
  const { data, error } = useRead("discussion.list", { project, limit: 200 });
  const create = () => createDiscussion(project);
  return (
    <>
      <ProjectHeader
        project={project}
        actions={
          <button type="button" className="quiet" onClick={create}>
            <Plus /> {tr("新建讨论", "New discussion")}
          </button>
        }
      />
      <Loading error={error} done={data !== undefined} />
      {data?.items.length === 0 && (
        <Empty
          icon={<MessagesSquare />}
          action={{ name: tr("新建讨论", "New discussion"), run: create }}
        >
          {tr("没有讨论", "No discussions")}
        </Empty>
      )}
      <div className={selected ? "split chosen" : "split"}>
        <div className="split-list">
          {data?.items.map((d) => (
            <Link
              key={d.id}
              href={`/project/${project}/discussions/${d.id}`}
              className="topic"
              aria-current={d.id === selected ? "true" : undefined}
            >
              <Avatar member={d.by.member} />
              <span className="grow truncate">{d.title}</span>
              {d.replyCount > 0 && <span className="count">{d.replyCount}</span>}
              <Time at={d.updatedAt} />
            </Link>
          ))}
        </div>
        {selected ? (
          <div className="split-detail">
            <Thread id={selected} />
          </div>
        ) : (
          data &&
          data.items.length > 0 && (
            <div className="split-blank">
              <MessagesSquare />
            </div>
          )
        )}
      </div>
    </>
  );
}
