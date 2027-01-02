import { Repeat, X } from "lucide-react";
import { editRecurrence, stopRecurrence } from "../../issue/recurrence.tsx";
import { useRead } from "../../lib/api.ts";
import { tr } from "../../lib/i18n.ts";
import { everyName } from "../../lib/names.ts";
import { ProjectChip } from "../../project/chip.tsx";
import { Avatar, Time } from "../../ui/bits.tsx";
import { IconButton } from "../../ui/controls.tsx";
import { Empty, Failed, Page } from "../../ui/page.tsx";

/** 定时重复的任务。在任务的菜单中设定。 */
export function RecurringSettings() {
  const { data: rows, error } = useRead("recurrence.list", {});
  return (
    <Page title={tr("定时任务", "Recurring issues")}>
      <Failed error={error} />
      {rows?.length === 0 && (
        <Empty icon={<Repeat />}>
          {tr("在任务的菜单中选「定时重复」", "Choose “Repeat” from an issue's menu")}
        </Empty>
      )}
      {rows && rows.length > 0 && (
        <div className="card">
          {rows.map((row) => (
            <div key={row.id} className="line">
              <Repeat className="muted" />
              <button
                type="button"
                className="bare grow"
                onClick={() => void editRecurrence(row.id)}
              >
                <span className="truncate">{row.title}</span>
              </button>
              <ProjectChip id={row.project.id} name={row.project.name} />
              <span className="muted">{everyName(row.every)}</span>
              <Time at={row.nextDue} date />
              <Avatar member={row.assignee} />
              <IconButton
                label={tr("停止重复", "Stop repeating")}
                onClick={(event) => stopRecurrence(row, event.currentTarget)}
              >
                <X />
              </IconButton>
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}
