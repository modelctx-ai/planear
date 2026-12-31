import type { TeamRef } from "../../../src/contract/index.ts";
import { write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { LookField, lookOf } from "../ui/object-icon.tsx";
import { openDialog } from "../ui/overlay.tsx";

export const createTeam = (done: (team: TeamRef) => void) =>
  openDialog(
    <Dialog
      title={tr("新建团队", "New team")}
      submit={tr("新建", "Create")}
      onSubmit={async (form) => {
        const { team } = await write("team.create", {
          key: textOf(form, "key").toUpperCase(),
          name: textOf(form, "name"),
          ...lookOf(form),
        });
        done(team);
      }}
    >
      <div className="pair">
        <LookField kind="team" />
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
          placeholder={tr("短码，如 FE", "Identifier, e.g. FE")}
        />
      </div>
    </Dialog>,
  );
