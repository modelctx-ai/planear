import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { usesField } from "../filter/index.ts";
import { allViews } from "../read/view.ts";
import { readWorkspace } from "../read/workspace.ts";
import { findProject } from "../refs.ts";
import { requireOpenProject } from "./shared/archive.ts";
import type { Handlers } from "./shared/handlers.ts";
import { diff, emitSettings, requireGuide } from "./shared/settings.ts";

function requireTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new SignalError(
      "invalid_input",
      tr(`无效的时区：${timeZone}`, `Invalid time zone: ${timeZone}`),
    );
  }
}

export const workspaceOps: Handlers<"workspace.update"> = {
  async "workspace.update"(tx, args) {
    const current = await readWorkspace(tx.db);
    const timeZone = args.timeZone ?? current.timeZone;
    requireTimeZone(timeZone);
    const guidance = args.guidance ?? current.guidance;
    if (guidance !== current.guidance) requireGuide(tx);
    const cleaning = current.cleanupSince !== null;
    const cleanup = args.cleanup ?? cleaning;
    if (cleanup !== cleaning)
      tx.requireHuman(
        tr("只有人能开关自动清理", "Only a human can turn automatic cleanup on or off"),
      );
    const feedback = args.feedbackProject
      ? await findProject(tx.db, args.feedbackProject)
      : undefined;
    if (feedback && feedback.key !== current.feedbackProject) {
      tx.requireHuman(
        tr(
          "只有人能决定反馈存到哪个项目",
          "Only a human can choose the project that collects feedback",
        ),
      );
      requireOpenProject(feedback);
    }
    const after = {
      ...current,
      name: args.name ?? current.name,
      timeZone,
      archiveMonths: args.archiveMonths === undefined ? current.archiveMonths : args.archiveMonths,
      // 已经开启的不重新起算。
      cleanupSince: cleanup ? (current.cleanupSince ?? tx.at) : null,
      guidance,
      feedbackProject: feedback?.key ?? current.feedbackProject,
    };
    await tx.db
      .updateTable("workspace")
      .set({
        name: after.name,
        time_zone: timeZone,
        archive_months: after.archiveMonths,
        cleanup_since: after.cleanupSince,
        guidance,
        ...(feedback && { feedback_project_id: feedback.id }),
      })
      .execute();
    if (timeZone !== current.timeZone) {
      // 自然日的边界变了，按日期筛选的视图等于换了条件。
      for (const view of await allViews(tx.db)) {
        if (!usesField(view.ownFilter, "created", "updated", "ended")) continue;
        await tx.db
          .updateTable("saved_view")
          .set({ query_version: view.queryVersion + 1 })
          .where("id", "=", view.id)
          .execute();
      }
    }
    const named = { id: "workspace", name: after.name };
    await emitSettings(tx, "workspace", named, "edited", diff(current, after));
    return { data: async () => ({ workspace: await readWorkspace(tx.db) }) };
  },
};
