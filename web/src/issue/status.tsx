import { CircleSlash } from "lucide-react";
import type { Issue, StatusRef } from "../../../src/contract/index.ts";
import { ApiError, read, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { PHASES } from "../lib/names.ts";
import { isEnded, isOpen } from "../lib/phase.ts";
import { askText } from "../ui/dialog.tsx";
import { PhaseIcon } from "../ui/icons.tsx";
import { attempt, type Menu, type MenuItem, toast } from "../ui/overlay.tsx";
import { together } from "../ui/undo.ts";
import { commit, common, listOf, type Target, type Targets, updateIssue } from "./change.ts";
import { deliver, review, withdrawDelivery } from "./delivery.tsx";
import { duplicateMenu } from "./relations.tsx";

/** 从现在到目标状态要填写内容的，名称后带「…」；到不了的淡显。 */
function reach(issue: Issue, { phase }: Pick<StatusRef, "phase">): "now" | "asks" | "blocked" {
  const from = issue.phase;
  if (phase === from || (isOpen(phase) && isOpen(from))) return "now";
  if (phase === "canceled") return isEnded(from) ? "blocked" : "asks";
  if (isEnded(from)) return isOpen(phase) ? "asks" : "blocked";
  if (phase === "in_progress") return "now";
  if (isOpen(phase)) return "asks";
  return isOpen(from) || (from === "in_progress" && phase === "done") ? "blocked" : "asks";
}

export async function statusMenu(issues: Targets): Promise<Menu> {
  const all = listOf(issues);
  const [issue] = all as [Issue];
  const menu = { placeholder: tr("状态", "Status"), hint: "S" };
  if (all.length > 1) return { ...menu, items: await manyStatuses(all) };
  const project = await read("project.get", { project: issue.projectId });
  return {
    ...menu,
    items: [
      ...project.statuses.map((status, index) => {
        const way = reach(issue, status);
        return {
          key: status.id,
          label: way === "asks" ? `${status.name}…` : status.name,
          icon: <PhaseIcon phase={status.phase} />,
          selected: status.id === issue.status.id,
          dim: way === "blocked",
          ...(index < 9 && { digit: index + 1 }),
          run: () => void moveTo(issue, status),
        };
      }),
      ...(isEnded(issue.phase)
        ? []
        : [
            {
              key: "duplicate",
              label: tr("重复…", "Duplicate…"),
              icon: <CircleSlash className="muted" />,
              menu: () => duplicateMenu(issue),
            },
          ]),
    ],
  };
}

/** 多条一起改时，只提供不必逐条填写说明的状态。 */
async function manyStatuses(issues: Issue[]): Promise<MenuItem[]> {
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
    attempt(() =>
      together(async () => {
        for (const project of projects) {
          const id = status.id || project.statuses.find((s) => s.phase === status.phase)?.id;
          const own = issues.filter((issue) => issue.projectId === project.id);
          if (id) await commit(own, { status: id });
        }
      }),
    );
  return [
    ...options.map((status, index) => ({
      key: status.id || status.phase,
      label: status.name,
      icon: <PhaseIcon phase={status.phase} />,
      selected: status.id === current,
      digit: index + 1,
      run: () => void move(status),
    })),
    {
      key: "canceled",
      label: `${PHASES.canceled}…`,
      icon: <PhaseIcon phase="canceled" />,
      run: () => cancel(issues),
    },
  ];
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
    // 待整理的不能直接领取，先移到待办。
    if (issue.phase === "backlog") {
      const status = await firstStatus(issue, "todo");
      if (status) await write("issue.update", { issue: issue.id, version: issue.version, status });
    }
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
export const reopen = (issues: Targets) => {
  const all = listOf(issues);
  const name =
    all.length > 1
      ? tr(`${all.length} 条任务`, plural(all.length, "issue"))
      : (all[0]?.identifier ?? "");
  askText(
    tr(`重新打开 ${name}`, `Reopen ${name}`),
    tr("原因", "Reason"),
    tr("重新打开", "Reopen"),
    async (reason) => {
      for (const issue of all) await write("issue.reopen", { issue: issue.id, reason });
    },
  );
};
