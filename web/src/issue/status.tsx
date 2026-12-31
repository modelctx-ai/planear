import type { Issue, StatusRef } from "../../../src/contract/index.ts";
import { ApiError, read, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { PHASES } from "../lib/names.ts";
import { askText } from "../ui/dialog.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { type Anchor, attempt, openMenu, toast } from "../ui/overlay.tsx";
import {
  common,
  isEnded,
  isOpen,
  listOf,
  type Target,
  type Targets,
  updateIssue,
} from "./change.ts";
import { deliver, review, withdrawDelivery } from "./delivery.tsx";

export async function openStatusMenu(issues: Targets, anchor?: Anchor) {
  const all = listOf(issues);
  const [issue] = all;
  if (!issue) return;
  if (all.length > 1) return openManyStatusMenu(all, anchor);
  await attempt(async () => {
    const project = await read("project.get", { project: issue.projectId });
    openMenu({
      anchor,
      placeholder: tr("改变状态", "Change status"),
      items: project.statuses.map((status) => ({
        key: status.id,
        label: status.name,
        icon: <PhaseIcon phase={status.phase} />,
        selected: status.id === issue.status.id,
        run: () => void moveTo(issue, status),
      })),
    });
  });
}

/** 多条一起改时，只提供不必逐条填写说明的状态。 */
async function openManyStatusMenu(issues: Issue[], anchor: Anchor) {
  await attempt(async () => {
    const ids = [...new Set(issues.map((issue) => issue.projectId))];
    const projects = await Promise.all(ids.map((project) => read("project.get", { project })));
    const [only] = projects;
    // 跨项目时各用本项目该阶段的第一个状态。
    const options =
      only && projects.length === 1
        ? only.statuses.filter((s) => isOpen(s.phase))
        : (["backlog", "todo"] as const).map((phase) => ({ id: "", name: PHASES[phase], phase }));
    const current = common(issues, (issue) => issue.status.id);
    const move = (status: { id: string; phase: Issue["phase"] }) =>
      attempt(async () => {
        for (const project of projects) {
          const id = status.id || project.statuses.find((s) => s.phase === status.phase)?.id;
          const own = issues.filter((issue) => issue.projectId === project.id);
          if (id) await write("issue.update_many", { issues: own.map((i) => i.id), status: id });
        }
      });
    openMenu({
      anchor,
      placeholder: tr("改变状态", "Change status"),
      items: [
        ...options.map((status) => ({
          key: status.id || status.phase,
          label: status.name,
          icon: <PhaseIcon phase={status.phase} />,
          selected: status.id === current,
          run: () => void move(status),
        })),
        {
          key: "canceled",
          label: PHASES.canceled,
          icon: <PhaseIcon phase="canceled" />,
          run: () => cancel(issues),
        },
      ],
    });
  });
}

/** 把目标状态换成对应的真实操作。跨阶段的变化经领取、交付、验收、取消完成，不直接改字段。 */
export async function moveTo(issue: Target, status: Pick<StatusRef, "phase"> & { id?: string }) {
  const { phase } = status;
  if (status.id === issue.status.id) return;
  if (phase === issue.phase || (isOpen(phase) && isOpen(issue.phase))) {
    const id = status.id ?? (await firstStatus(issue, phase));
    if (id && id !== issue.status.id) await updateIssue(issue, { status: id });
    return;
  }
  if (phase === "canceled") return cancel(issue);
  if (isEnded(issue.phase)) {
    if (isOpen(phase)) return reopen(issue);
    return toast(
      tr(
        `${issue.identifier} 已结束，请先移回待办`,
        `${issue.identifier} is closed. Move it back to Todo first`,
      ),
      true,
    );
  }
  if (phase === "in_progress") {
    if (issue.phase === "in_review") return withdrawDelivery(issue);
    return claim(issue);
  }
  if (isOpen(phase)) {
    if (issue.claim) return endClaim(issue);
    return review(issue);
  }
  if (issue.phase === "in_review") return review(issue);
  if (issue.phase === "in_progress") return deliver(issue);
  toast(
    tr(
      `${issue.identifier} 尚未领取，先移到进行中`,
      `${issue.identifier} has not been claimed. Move it to In Progress first`,
    ),
    true,
  );
}

async function firstStatus(issue: Target, phase: Issue["phase"]) {
  const project = await read("project.get", { project: issue.projectId });
  return project.statuses.find((s) => s.phase === phase)?.id;
}

export async function claim(issue: Target, startBlockedReason?: string): Promise<unknown> {
  try {
    return await write("issue.claim", {
      issue: issue.id,
      ...(startBlockedReason && { startBlockedReason }),
    });
  } catch (error) {
    if (!startBlockedReason && error instanceof ApiError && error.failure.code === "blocked") {
      return askText(
        error.message,
        tr("仍要开工的理由", "Why start anyway"),
        tr("带阻塞开工", "Start while blocked"),
        (text) => claim(issue, text),
      );
    }
    return attempt(() => Promise.reject(error));
  }
}

/** 自己的领取写交接说明，别人的写收回原因。 */
export async function endClaim(issue: Target) {
  const { claim: held } = issue;
  if (!held) return;
  const me = await read("member.me", {});
  if (held.session.member.id === me.id) {
    askText(
      tr("释放领取", "Release claim"),
      tr("做到哪里，下一步是什么", "What is done, and what comes next"),
      tr("释放", "Release"),
      (note) => write("claim.release", { claim: held.id, note }),
    );
  } else {
    askText(tr("收回领取", "Revoke claim"), tr("原因", "Reason"), tr("收回", "Revoke"), (reason) =>
      write("claim.revoke", { claim: held.id, reason }),
    );
  }
}

export function cancel(issues: Targets) {
  const open = listOf(issues).filter((issue) => !isEnded(issue.phase));
  const [first] = open;
  if (!first) return;
  askText(
    open.length > 1
      ? tr(`取消 ${open.length} 条任务`, `Cancel ${plural(open.length, "issue")}`)
      : tr(`取消 ${first.identifier}`, `Cancel ${first.identifier}`),
    tr("原因", "Reason"),
    tr("取消任务", "Cancel issue"),
    async (reason) => {
      for (const issue of open) await write("issue.cancel", { issue: issue.id, reason });
    },
  );
}
export const reopen = (issue: Target) =>
  askText(
    tr(`重新打开 ${issue.identifier}`, `Reopen ${issue.identifier}`),
    tr("原因", "Reason"),
    tr("重新打开", "Reopen"),
    (reason) => write("issue.reopen", { issue: issue.id, reason }),
  );
