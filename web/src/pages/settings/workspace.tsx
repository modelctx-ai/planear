import { ARCHIVED_MONTHS, RESTORABLE_DAYS } from "../../../../src/contract/cleanup.ts";
import { useRead, write } from "../../lib/api.ts";
import { plural, tr } from "../../lib/i18n.ts";
import { Choice, Inline, Switch } from "../../ui/controls.tsx";
import { attempt } from "../../ui/overlay.tsx";
import { Failed, Page } from "../../ui/page.tsx";

export function WorkspaceSettings() {
  const { data: workspace, error } = useRead("workspace.get", {});
  const { data: projects = [] } = useRead("project.list", {});
  if (!workspace) return <Failed error={error} />;
  const feedback = workspace.feedbackProject ?? "";
  // 还没有去处，或它已归档而不在列表里。
  const collecting = projects.some((p) => p.key === feedback);
  const firstUse = tr("首次反馈时新建", "New project on first use");
  return (
    <Page title={tr("工作空间", "Workspace")}>
      <div className="card">
        <div className="setting">
          <span className="grow">{tr("名称", "Name")}</span>
          <Inline
            label={tr("名称", "Name")}
            value={workspace.name}
            required
            save={(name) => write("workspace.update", { name })}
          />
        </div>
        <div className="setting">
          <span className="grow">{tr("时区", "Time zone")}</span>
          <Inline
            label={tr("时区", "Time zone")}
            value={workspace.timeZone}
            required
            list="time-zones"
            save={(timeZone) => write("workspace.update", { timeZone })}
          />
          <datalist id="time-zones">
            {Intl.supportedValuesOf("timeZone").map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
        </div>
        <Choice
          label={tr("自动归档已结束且没有动静的", "Archive closed items after inactivity")}
          value={String(workspace.archiveMonths ?? "")}
          options={[
            ["", tr("不自动", "Never")],
            ...[1, 2, 3, 6, 9, 12].map((months): [string, string] => [
              String(months),
              tr(`${months} 个月`, plural(months, "month")),
            ]),
          ]}
          onChange={(months) =>
            void attempt(() =>
              write("workspace.update", { archiveMonths: months ? Number(months) : null }),
            )
          }
        />
        <Choice
          label={tr("Agent 对 Signal 的反馈存到", "Store agents' feedback on Signal in")}
          value={feedback}
          options={[
            ...(collecting ? [] : [[feedback, feedback || firstUse] as [string, string]]),
            ...projects.map((p): [string, string] => [p.key, p.name]),
          ]}
          onChange={(feedbackProject) =>
            void attempt(() => write("workspace.update", { feedbackProject }))
          }
        />
        <Switch
          label={tr(
            `自动删除归档满 ${ARCHIVED_MONTHS} 个月的项目，已删除的 ${RESTORABLE_DAYS} 天后彻底清除`,
            `Delete projects archived for ${ARCHIVED_MONTHS} months, and remove deleted items for good after ${RESTORABLE_DAYS} days`,
          )}
          checked={workspace.cleanupSince !== null}
          onChange={(cleanup) => void attempt(() => write("workspace.update", { cleanup }))}
        />
      </div>
    </Page>
  );
}
