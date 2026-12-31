import { navigate } from "wouter/use-browser-location";
import type { TeamRef } from "../../../src/contract/index.ts";
import { MarkdownField } from "../common/field.tsx";
import { write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { LookField, lookOf } from "../ui/object-icon.tsx";
import { openDialog } from "../ui/overlay.tsx";

/** 从团队页新建的项目直接属于该团队。 */
export const createProject = (team?: TeamRef) =>
  openDialog(
    <Dialog
      title={tr("新建项目", "New project")}
      submit={tr("新建", "Create")}
      onSubmit={async (form) => {
        const { project } = await write("project.create", {
          key: textOf(form, "key").toUpperCase(),
          name: textOf(form, "name"),
          ...lookOf(form),
          goal: textOf(form, "goal"),
          lead: "me",
          ...(team && { team: team.id }),
        });
        navigate(`/project/${project.key}`);
      }}
    >
      <div className="pair">
        <LookField kind="project" />
        <input
          name="name"
          required
          data-focus
          aria-label={tr("名称", "Name")}
          placeholder={tr("名称", "Name")}
        />
        <input
          name="key"
          required
          maxLength={10}
          pattern="[A-Za-z][A-Za-z0-9]*"
          aria-label={tr("短码", "Identifier")}
          placeholder={tr("短码，如 WEB", "Identifier, e.g. WEB")}
        />
      </div>
      <MarkdownField
        name="goal"
        rows={3}
        aria-label={tr("目标", "Goal")}
        placeholder={tr("目标", "Goal")}
      />
    </Dialog>,
  );
