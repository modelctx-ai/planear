import { useEffect, useState } from "react";
import type { Filter, Project, ProjectHealth } from "../../../src/contract/index.ts";
import { Post } from "../common/comments.tsx";
import { MarkdownField } from "../common/field.tsx";
import { read, useRead, write } from "../lib/api.ts";
import { dateOf, shortDate } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { HEALTH, UNFINISHED } from "../lib/names.ts";
import { textOf } from "../ui/dialog.tsx";
import { HealthIcon } from "../ui/icons.tsx";
import { attempt } from "../ui/overlay.tsx";

/** 项目动态：写明健康度、现状和进展，最近的在前。 */

const SINCE = "today-7";
/** 上次动态以来完成、新增和正被阻塞的，作为正文的开头。 */
async function changesOf(project: Project): Promise<string> {
  const { items: last } = await read("project_update.list", { project: project.id, limit: 1 });
  const from = last[0] ? dateOf(new Date(last[0].createdAt)) : SINCE;
  const within = (field: "created" | "ended"): Filter => ({ field, op: "between", from });
  const parts: [name: string, conditions: Filter[]][] = [
    [tr("完成", "Done"), [within("ended"), { field: "phase", op: "in", values: ["done"] }]],
    [tr("新增", "Added"), [within("created"), UNFINISHED]],
    [tr("被阻塞", "Blocked"), [{ field: "blocked", op: "is", value: true }]],
  ];
  const written = await Promise.all(
    parts.map(async ([name, conditions]) => {
      const { items } = await read("issue.list", {
        filter: { all: [{ field: "project", op: "in", values: [project.id] }, ...conditions] },
        limit: 20,
      });
      const lines = items.map(({ identifier, title }) => `- ${identifier} ${title}`);
      return lines.length ? `**${name}**\n\n${lines.join("\n")}` : "";
    }),
  );
  return written.filter(Boolean).join("\n\n");
}

interface Draft {
  health: ProjectHealth;
  progress: string;
  body: string;
}
const draftKey = (project: string) => `update-draft:${project}`;
const draftOf = (project: string): Draft | null =>
  JSON.parse(localStorage.getItem(draftKey(project)) ?? "null");

/** 上次动态以来完成比例的变化，如「1月3日起 14% → 33%」。 */
function useGrowth(project: Project): string | null {
  const { data } = useRead("progress.chart", { project: project.id });
  const since = project.lastUpdateAt && dateOf(new Date(project.lastUpdateAt));
  const now = data?.days.at(-1);
  const then = since ? data?.days.findLast(({ day }) => day <= since) : data?.days[0];
  if (!now?.total || !then) return null;
  const share = ({ done, total }: typeof now) => (total ? Math.floor((done / total) * 100) : 0);
  const day = shortDate(new Date(`${since ?? then.day}T00:00:00`));
  return tr(
    `${day}起 ${share(then)}% → ${share(now)}%`,
    `${share(then)}% → ${share(now)}% since ${day}`,
  );
}

/** 就地写一条动态。收起后写过的内容留在本浏览器，发布后清除。 */
export function WriteUpdate({ project, onClose }: { project: Project; onClose: () => void }) {
  const [start, setStart] = useState(() => draftOf(project.id));
  const growth = useGrowth(project);
  const { health, progress } = project;
  const ready = start !== null;
  // 只在打开时取一次，写的过程中不再覆盖
  useEffect(() => {
    if (ready) return;
    const open = (body: string) =>
      setStart({ health: health ?? "on_track", progress: progress ?? "", body });
    changesOf(project).then(open, () => open(""));
  }, []);
  if (!start) return null;
  const valuesOf = (element: HTMLFormElement): Draft => {
    const form = new FormData(element);
    return {
      health: textOf(form, "health") as ProjectHealth,
      progress: textOf(form, "progress"),
      body: textOf(form, "body"),
    };
  };
  return (
    <form
      className="write-update"
      onInput={({ currentTarget }) =>
        localStorage.setItem(draftKey(project.id), JSON.stringify(valuesOf(currentTarget)))
      }
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.defaultPrevented) return;
        if (event.key === "Escape") onClose();
        else if (event.key === "Enter" && (event.metaKey || event.ctrlKey))
          event.currentTarget.requestSubmit();
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        const { body, progress, health } = valuesOf(event.currentTarget);
        const posted = await attempt(() =>
          write("project_update.create", {
            project: project.id,
            health,
            ...(progress && { progress }),
            body: growth ? `${body}\n\n${growth}` : body,
          }),
        );
        if (!posted) return;
        localStorage.removeItem(draftKey(project.id));
        onClose();
      }}
    >
      <fieldset className="pills" aria-label={tr("健康度", "Health")}>
        {(Object.keys(HEALTH) as ProjectHealth[]).map((health) => (
          <label key={health}>
            <input
              type="radio"
              name="health"
              value={health}
              required
              defaultChecked={health === start.health}
            />
            <HealthIcon health={health} /> {HEALTH[health]}
          </label>
        ))}
      </fieldset>
      <input
        name="progress"
        aria-label={tr("一句话现状", "Status in one sentence")}
        placeholder={tr("一句话现状", "Status in one sentence")}
        defaultValue={start.progress}
      />
      <MarkdownField
        name="body"
        required
        autoFocus
        rows={8}
        defaultValue={start.body}
        aria-label={tr("进展、风险和接下来要做的", "Progress, risks and what comes next")}
        placeholder={tr("进展、风险和接下来要做的", "Progress, risks and what comes next")}
      />
      <footer>
        <span className="muted">{growth}</span>
        <span className="grow" />
        <button type="button" className="quiet" onClick={onClose}>
          {tr("取消", "Cancel")}
        </button>
        <button type="submit" className="primary">
          {tr("发布", "Post")}
        </button>
      </footer>
    </form>
  );
}

export function ProjectUpdates({ project }: { project: Project }) {
  const { data } = useRead("project_update.list", { project: project.id, limit: 50 });
  return (
    <div className="updates">
      {data?.items.map((update) => (
        <Post
          key={update.id}
          post={update}
          lead={<HealthIcon health={update.health} />}
          link={`/project/${project.key}`}
          save={(body) => write("project_update.update", { update: update.id, body })}
          remove={() => write("project_update.delete", { update: update.id })}
        />
      ))}
    </div>
  );
}
