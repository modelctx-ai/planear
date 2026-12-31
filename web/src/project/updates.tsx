import type { Filter, Project, ProjectHealth } from "../../../src/contract/index.ts";
import { Post } from "../common/comments.tsx";
import { MarkdownField } from "../common/field.tsx";
import { read, useRead, write } from "../lib/api.ts";
import { dateOf } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { HEALTH, UNFINISHED } from "../lib/names.ts";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { HealthIcon } from "../ui/icons.tsx";
import { attempt, openDialog } from "../ui/overlay.tsx";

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

export const writeUpdate = (project: Project) =>
  attempt(async () => openUpdate(project, await changesOf(project)));

const openUpdate = (project: Project, changes: string) =>
  openDialog(
    <Dialog
      title={tr("发布动态", "Post update")}
      submit={tr("发布", "Post")}
      onSubmit={(form) => {
        const progress = textOf(form, "progress");
        return write("project_update.create", {
          project: project.id,
          health: textOf(form, "health") as ProjectHealth,
          ...(progress && { progress }),
          body: textOf(form, "body"),
        });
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
              defaultChecked={health === (project.health ?? "on_track")}
            />
            <HealthIcon health={health} /> {HEALTH[health]}
          </label>
        ))}
      </fieldset>
      <input
        name="progress"
        aria-label={tr("一句话现状", "Status in one sentence")}
        placeholder={tr("一句话现状", "Status in one sentence")}
        defaultValue={project.progress ?? ""}
      />
      <MarkdownField
        name="body"
        required
        data-focus
        rows={10}
        defaultValue={changes}
        aria-label={tr("进展、风险和接下来要做的", "Progress, risks and what comes next")}
        placeholder={tr("进展、风险和接下来要做的", "Progress, risks and what comes next")}
      />
    </Dialog>,
  );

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
