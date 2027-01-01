import { Ban, Combine, Ellipsis, FolderInput } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import type { Filter, Label, LabelGroup } from "../../../../src/contract/index.ts";
import { read, useRead, write } from "../../lib/api.ts";
import { plural, tr } from "../../lib/i18n.ts";
import { Dot, labelColor } from "../../ui/bits.tsx";
import { AddLine, IconButton, Inline, Switch } from "../../ui/controls.tsx";
import {
  type Anchor,
  attempt,
  confirmMenu,
  type Menu,
  type MenuItem,
  openMenu,
  pointOf,
  toast,
} from "../../ui/overlay.tsx";
import { Failed, Page } from "../../ui/page.tsx";
import { Pick, SelectionBar, usePicked } from "../../ui/selection.tsx";

const carrying = (labels: Label[]): Filter => ({
  field: "label",
  op: "any",
  values: labels.map(({ id }) => id),
});
const updateAll = (labels: Label[], change: { group?: string | null; disabled?: boolean }) =>
  attempt(async () => {
    for (const { id } of labels) await write("label.update", { label: id, ...change });
  });

/** 移到另一个标签组，或移出。 */
const groupMenu = (labels: Label[], groups: LabelGroup[]): Menu => {
  const places = new Set(labels.map((label) => label.group?.id ?? null));
  return {
    placeholder: tr("移到组", "Move to group"),
    items: [...groups, { id: null, name: tr("未分组", "Ungrouped") }].map(({ id, name }) => ({
      key: id ?? "",
      label: name,
      selected: places.size === 1 && places.has(id),
      run: () => void updateAll(labels, { group: id }),
    })),
  };
};

/** 先选保留哪一个，写明会改动多少条任务，再确认一次。 */
const mergeMenu = (labels: Label[], anchor: Anchor, done: () => void): Menu => ({
  placeholder: tr("合并到", "Merge into"),
  items: labels
    .filter(({ disabled }) => !disabled)
    .map((into) => ({
      key: into.id,
      label: into.name,
      icon: <Dot color={labelColor(into)} />,
      run: () =>
        void attempt(async () => {
          const gone = labels.filter((label) => label !== into);
          const { total } = await read("issue.list", { filter: carrying(gone), limit: 1 });
          const merge = async () => {
            await write("label.merge", { labels: gone.map(({ id }) => id), into: into.id });
            toast(tr(`已合并到“${into.name}”`, `Merged into “${into.name}”`));
            done();
          };
          confirmMenu(
            tr("合并后不能撤销", "This cannot be undone"),
            total
              ? tr(`合并，改动 ${total} 条任务`, `Merge and change ${plural(total, "issue")}`)
              : tr("合并", "Merge"),
            merge,
            anchor,
          );
        }),
    })),
});

export function LabelSettings() {
  const { data: groups = [], error } = useRead("label_group.list", {});
  const { data: labels = [] } = useRead("label.list", {});
  const { data: used } = useRead("issue.groups", { groupBy: { field: "label" } });
  const [words, setWords] = useState("");
  const [dragged, setDragged] = useState<Label | null>(null);
  const sections = [...groups, null].map((group) => ({
    group,
    labels: labels
      .filter((label) => (label.group?.id ?? null) === (group?.id ?? null))
      .filter(({ name }) => name.toLowerCase().includes(words.trim().toLowerCase()))
      .toSorted((a, b) => Number(a.disabled) - Number(b.disabled)),
  }));
  const { picked, chosen, pick, clear } = usePicked(sections.flatMap((section) => section.labels));
  const disabling = chosen.some(({ disabled }) => !disabled);

  const openActions = (label: Label, anchor: Anchor) => {
    const items: (MenuItem | false)[] = [
      groups.length > 0 && {
        key: "move",
        label: tr("移到组", "Move to group"),
        icon: <FolderInput />,
        menu: () => groupMenu([label], groups),
      },
      {
        key: "disable",
        label: label.disabled ? tr("启用", "Enable") : tr("停用", "Disable"),
        icon: <Ban />,
        run: () => void updateAll([label], { disabled: !label.disabled }),
      },
    ];
    openMenu({
      anchor,
      plain: true,
      placeholder: label.name,
      items: items.filter((item) => item !== false),
    });
  };
  return (
    <Page
      title={tr("标签", "Labels")}
      actions={
        <input
          type="search"
          className="header-search"
          aria-label={tr("按名称过滤", "Filter by name")}
          placeholder={tr("按名称过滤", "Filter by name")}
          value={words}
          onChange={(event) => setWords(event.target.value)}
        />
      }
    >
      <Failed error={error} />
      {sections.map(({ group, labels: own }) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: 键盘用户在「⋯」里换组
        <section
          key={group?.id ?? ""}
          hidden={words.trim() !== "" && !own.length}
          onDragOver={(event) => {
            if (dragged && (dragged.group?.id ?? null) !== (group?.id ?? null))
              event.preventDefault();
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (dragged) void updateAll([dragged], { group: group?.id ?? null });
          }}
        >
          {group ? <GroupLine group={group} /> : <h2>{tr("未分组", "Ungrouped")}</h2>}
          <div className="card">
            {own.map((label) => (
              <LabelLine
                key={label.id}
                label={label}
                count={used?.groups.find(({ key }) => key === label.id)?.count ?? 0}
                picked={picked.has(label.id)}
                onPick={(range) => pick(label, range)}
                onDrag={setDragged}
                openActions={(anchor) => openActions(label, anchor)}
              />
            ))}
            <AddLine
              label={tr("新标签", "New label")}
              add={(name) => write("label.create", { name, ...(group && { group: group.id }) })}
            />
          </div>
        </section>
      ))}
      <AddLine
        label={tr("新标签组", "New label group")}
        add={(name) => write("label_group.create", { name })}
      />
      {chosen.length > 0 && (
        <SelectionBar
          count={tr(`已选 ${chosen.length} 个`, `${chosen.length} selected`)}
          clear={clear}
          actions={[
            {
              key: "move",
              name: tr("移到组", "Move to group"),
              icon: <FolderInput />,
              run: (anchor) => openMenu({ anchor, ...groupMenu(chosen, groups) }),
            },
            ...(chosen.length > 1
              ? [
                  {
                    key: "merge",
                    name: tr("合并", "Merge"),
                    icon: <Combine />,
                    run: (anchor: Element) =>
                      openMenu({ anchor, ...mergeMenu(chosen, anchor, clear) }),
                  },
                ]
              : []),
            {
              key: "disable",
              name: disabling ? tr("停用", "Disable") : tr("启用", "Enable"),
              icon: <Ban />,
              run: () => void updateAll(chosen, { disabled: disabling }),
            },
          ]}
        />
      )}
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

function LabelLine({
  label,
  count,
  picked,
  onPick,
  onDrag,
  openActions,
}: {
  label: Label;
  count: number;
  picked: boolean;
  onPick: (range: boolean) => void;
  onDrag: (label: Label | null) => void;
  openActions: (anchor: Anchor) => void;
}) {
  const update = (change: { name?: string; color?: string; description?: string }) =>
    write("label.update", { label: label.id, ...change });
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 右键与拖动在「⋯」中都有
    <div
      className={`line pickable${label.disabled ? " disabled" : ""}${picked ? " picked" : ""}`}
      data-label={label.name}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", label.name);
        onDrag(label);
      }}
      onDragEnd={() => onDrag(null)}
      onContextMenu={(event) => {
        if ((event.target as Element).closest("input")) return;
        event.preventDefault();
        openActions(pointOf(event));
      }}
    >
      <Pick name={label.name} picked={picked} onPick={onPick} />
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
      {count > 0 && (
        <Link
          className="ratio"
          title={tr(`${count} 条任务`, plural(count, "issue"))}
          href={`/issues?q=${encodeURIComponent(JSON.stringify({ filter: { all: [carrying([label])] } }))}`}
        >
          {count}
        </Link>
      )}
      <IconButton
        label={tr(`${label.name}的操作`, `${label.name} actions`)}
        onClick={(event) => openActions(event.currentTarget)}
      >
        <Ellipsis />
      </IconButton>
    </div>
  );
}
