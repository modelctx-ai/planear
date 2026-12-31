import type { Project, ProjectHealth } from "../../../src/contract/index.ts";
import { Post } from "../common/comments.tsx";
import { uploads } from "../common/uploads.tsx";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { HEALTH } from "../lib/names.ts";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { HealthIcon } from "../ui/icons.tsx";
import { openDialog } from "../ui/overlay.tsx";

/** 项目动态：写明健康度、现状和进展，最近的在前。 */

export const writeUpdate = (project: Project) =>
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
      <fieldset className="healths" aria-label={tr("健康度", "Health")}>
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
      <textarea
        name="body"
        required
        data-focus
        rows={6}
        aria-label={tr("进展、风险和接下来要做的", "Progress, risks and what comes next")}
        placeholder={tr("进展、风险和接下来要做的", "Progress, risks and what comes next")}
        {...uploads}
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
