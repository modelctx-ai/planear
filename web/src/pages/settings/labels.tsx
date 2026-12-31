import { FolderInput } from "lucide-react";
import type { Label, LabelGroup } from "../../../../src/contract/index.ts";
import { useRead, write } from "../../lib/api.ts";
import { tr } from "../../lib/i18n.ts";
import { labelColor } from "../../ui/bits.tsx";
import { AddLine, IconButton, Inline, Switch } from "../../ui/controls.tsx";
import { attempt, openMenu } from "../../ui/overlay.tsx";
import { Failed, Page } from "../../ui/page.tsx";

export function LabelSettings() {
  const { data: groups = [], error } = useRead("label_group.list", {});
  const { data: labels = [] } = useRead("label.list", {});
  return (
    <Page title={tr("标签", "Labels")}>
      <Failed error={error} />
      {groups.map((group) => (
        <section key={group.id}>
          <GroupLine group={group} />
          <LabelList
            labels={labels.filter((l) => l.group?.id === group.id)}
            group={group.id}
            groups={groups}
          />
        </section>
      ))}
      <section>
        <h2>{tr("未分组", "Ungrouped")}</h2>
        <LabelList labels={labels.filter((l) => !l.group)} groups={groups} />
      </section>
      <AddLine
        label={tr("新标签组", "New label group")}
        add={(name) => write("label_group.create", { name })}
      />
    </Page>
  );
}

const GroupLine = ({ group }: { group: LabelGroup }) => (
  <div className="line heading">
    <Inline
      label={tr("标签组名称", "Label group name")}
      value={group.name}
      required
      save={(name) => write("label_group.update", { group: group.id, name })}
    />
    <span className="grow" />
    <Switch
      label={tr("单选", "Single choice")}
      checked={group.exclusive}
      onChange={(exclusive) =>
        void attempt(() => write("label_group.update", { group: group.id, exclusive }))
      }
    />
  </div>
);

/** 移到另一个标签组，或移出。 */
const moveLabel = (label: Label, groups: LabelGroup[], anchor: Element) =>
  openMenu({
    anchor,
    placeholder: tr(`把“${label.name}”移到`, `Move “${label.name}” to`),
    items: [...groups, { id: null, name: tr("未分组", "Ungrouped") }]
      .filter(({ id }) => id !== (label.group?.id ?? null))
      .map(({ id, name }) => ({
        key: id ?? "",
        label: name,
        run: () => void attempt(() => write("label.update", { label: label.id, group: id })),
      })),
  });

const LabelList = ({
  labels,
  group,
  groups,
}: {
  labels: Label[];
  group?: string;
  groups: LabelGroup[];
}) => (
  <div className="card">
    {labels
      .toSorted((a, b) => Number(a.disabled) - Number(b.disabled))
      .map((label) => {
        const update = (change: { name?: string; color?: string; description?: string }) =>
          write("label.update", { label: label.id, ...change });
        return (
          <div key={label.id} className={label.disabled ? "line disabled" : "line"}>
            <input
              key={labelColor(label)}
              type="color"
              aria-label={tr(`${label.name}的颜色`, `${label.name} color`)}
              defaultValue={labelColor(label)}
              // 选色过程中不断变化，关闭后才保存。
              onBlur={(event) => {
                const color = event.target.value;
                if (color !== labelColor(label)) void attempt(() => update({ color }));
              }}
            />
            <Inline
              label={tr("标签名称", "Label name")}
              value={label.name}
              required
              save={(name) => update({ name })}
            />
            <Inline
              label={tr(`${label.name}的说明`, `${label.name} description`)}
              value={label.description}
              placeholder={tr("说明", "Description")}
              save={(description) => update({ description })}
            />
            {groups.length > 0 && (
              <IconButton
                label={tr(`移动${label.name}`, `Move ${label.name}`)}
                onClick={(event) => moveLabel(label, groups, event.currentTarget)}
              >
                <FolderInput />
              </IconButton>
            )}
            <button
              type="button"
              className="quiet"
              onClick={() =>
                void attempt(() =>
                  write("label.update", { label: label.id, disabled: !label.disabled }),
                )
              }
            >
              {label.disabled ? tr("启用", "Enable") : tr("停用", "Disable")}
            </button>
          </div>
        );
      })}
    <AddLine
      label={tr("新标签", "New label")}
      add={(name) => write("label.create", { name, ...(group && { group }) })}
    />
  </div>
);
