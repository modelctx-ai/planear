import { Ellipsis, FolderInput, GripVertical, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import type {
  Label,
  LabelGroup,
  Phase,
  Project,
  ReviewMode,
  StatusRef,
} from "../../../src/contract/index.ts";
import { ApiError, useRead, write } from "../api.ts";
import { labelColor, PhaseIcon } from "../bits.tsx";
import { Choice, Segments, Switch } from "../display.tsx";
import { updateProject } from "../fields.tsx";
import { LANGUAGES, type Language, language, list, setLanguage, tr } from "../i18n.ts";
import { PHASES, REVIEW_MODES } from "../names.ts";
import { editTemplate } from "../templates.tsx";
import { applyTheme, currentTheme, THEMES, type Theme } from "../theme.ts";
import { attempt, confirmMenu, Failed, IconButton, openMenu, PageHeader, toast } from "../ui.tsx";

export const Page = ({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) => (
  <>
    <PageHeader title={<h1>{title}</h1>} actions={actions} />
    <div className="settings">{children}</div>
  </>
);

/** 直接在原处改，回车或离开即保存，Esc 放弃。被拒绝时恢复原值。 */
export function Inline({
  label,
  value,
  save,
  required = false,
  ...rest
}: {
  label: string;
  value: string;
  save: (value: string) => Promise<unknown>;
  required?: boolean;
  type?: string;
  list?: string;
  min?: number;
  placeholder?: string;
}) {
  return (
    <input
      key={value}
      className="inline"
      aria-label={label}
      defaultValue={value}
      {...rest}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") event.currentTarget.value = value;
        if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
      }}
      onBlur={async (event) => {
        const field = event.currentTarget;
        const next = field.value.trim();
        if (next === value) return;
        const saved = !(required && !next) && (await attempt(() => save(next)));
        if (!saved) field.value = value;
      }}
    />
  );
}

/** 输入名称后回车新增，可连续添加。 */
export function AddLine({
  label,
  add,
  autoFocus = false,
  onLeave,
}: {
  label: string;
  add: (name: string) => Promise<unknown>;
  autoFocus?: boolean;
  onLeave?: () => void;
}) {
  return (
    <form
      className="line"
      onSubmit={async (event) => {
        event.preventDefault();
        const field = event.currentTarget.elements.namedItem("name") as HTMLInputElement;
        const name = field.value.trim();
        if (name && (await attempt(() => add(name)))) field.value = "";
      }}
    >
      <Plus className="muted" />
      <input
        name="name"
        className="inline"
        aria-label={label}
        placeholder={label}
        autoFocus={autoFocus}
        onBlur={(event) => !event.target.value.trim() && onLeave?.()}
        onKeyDown={(event) => event.key === "Escape" && onLeave?.()}
      />
    </form>
  );
}

export function WorkspaceSettings() {
  const { data: workspace, error } = useRead("workspace.get", {});
  const [theme, setTheme] = useState(currentTheme);
  if (!workspace) return <Failed error={error} />;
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
      </div>
      <h2>{tr("主题", "Theme")}</h2>
      <Segments
        options={
          Object.fromEntries(
            Object.entries(THEMES).map(([key, name]) => [key, [name, null] as const]),
          ) as Record<Theme, readonly [string, ReactNode]>
        }
        value={theme}
        onChange={(next) => {
          applyTheme(next);
          setTheme(next);
        }}
      />
      <h2>{tr("语言", "Language")}</h2>
      <Segments
        options={
          Object.fromEntries(
            Object.entries(LANGUAGES).map(([key, name]) => [key, [name, null] as const]),
          ) as Record<Language, readonly [string, ReactNode]>
        }
        value={language}
        onChange={setLanguage}
      />
    </Page>
  );
}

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

/** 新建任务时可套用的模板。 */
export function TemplateSettings() {
  const { data: templates = [], error } = useRead("template.list", {});
  return (
    <Page
      title={tr("模板", "Templates")}
      actions={
        <button type="button" className="quiet" onClick={() => void editTemplate()}>
          <Plus /> {tr("新建模板", "New template")}
        </button>
      }
    >
      <Failed error={error} />
      {templates.length > 0 && (
        <div className="card">
          {templates.map((template) => (
            <div key={template.id} className="line">
              <button
                type="button"
                className="bare grow"
                onClick={() => void editTemplate(template, template)}
              >
                <span className="truncate">{template.name}</span>
              </button>
              {template.project && <span className="project-key">{template.project.key}</span>}
              <IconButton
                label={tr("删除模板", "Delete template")}
                onClick={(event) =>
                  confirmMenu(
                    tr("删除模板", "Delete template"),
                    tr(`删除“${template.name}”`, `Delete “${template.name}”`),
                    () => write("template.delete", { template: template.id }),
                    event.currentTarget,
                  )
                }
              >
                <Trash2 />
              </IconButton>
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}

export function ProjectSettings({ project: key }: { project: string }) {
  const { data: project, error } = useRead("project.get", { project: key });
  if (!project) return <Failed error={error} />;
  return (
    <Page title={project.name}>
      <h2>{tr("任务状态", "Issue statuses")}</h2>
      <Statuses project={project} />
      <div className="card">
        <Choice
          label={tr("默认验收方式", "Default review mode")}
          value={project.reviewMode}
          options={Object.entries(REVIEW_MODES)}
          onChange={(mode) => void updateProject(project, { reviewMode: mode as ReviewMode })}
        />
        <div className="setting">
          <span className="grow">{tr("多少分钟没有动静算停滞", "Stalled after (minutes)")}</span>
          <Inline
            label={tr("停滞分钟", "Stall minutes")}
            value={String(project.stallMinutes)}
            type="number"
            min={1}
            required
            save={(minutes) =>
              write("project.update", {
                project: project.id,
                version: project.version,
                stallMinutes: Number(minutes),
              })
            }
          />
        </div>
      </div>
    </Page>
  );
}

/** 按阶段分块，只能在同一阶段内调整次序。 */
function Statuses({ project }: { project: Project }) {
  const { statuses } = project;
  const [dragging, setDragging] = useState<StatusRef | null>(null);
  const [adding, setAdding] = useState<Phase | null>(null);
  /** 换到目标现在的位置。 */
  const moveTo = (status: StatusRef, target: StatusRef | undefined) =>
    target &&
    void attempt(() =>
      write("status.update", {
        project: project.id,
        status: status.id,
        position: statuses.indexOf(target),
      }),
    );
  return (
    <div className="card">
      {(Object.keys(PHASES) as Phase[]).map((phase) => {
        const own = statuses.filter((s) => s.phase === phase);
        return (
          <section key={phase}>
            <h3 className="sub-group">
              {PHASES[phase]}
              <IconButton
                label={tr(`在${PHASES[phase]}阶段新增状态`, `Add status to ${PHASES[phase]}`)}
                onClick={() => setAdding(phase)}
              >
                <Plus />
              </IconButton>
            </h3>
            {own.map((status, index) => (
              // biome-ignore lint/a11y/noStaticElementInteractions: 键盘用户在菜单中上移、下移
              <div
                key={status.id}
                className="line"
                data-status={status.name}
                draggable={own.length > 1}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", status.name);
                  setDragging(status);
                }}
                onDragEnd={() => setDragging(null)}
                onDragOver={(event) => dragging?.phase === phase && event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragging && dragging.id !== status.id) moveTo(dragging, status);
                }}
              >
                {own.length > 1 && <GripVertical className="muted grip" />}
                <PhaseIcon phase={phase} />
                <Inline
                  label={tr("状态名称", "Status name")}
                  value={status.name}
                  required
                  save={(name) =>
                    write("status.update", { project: project.id, status: status.id, name })
                  }
                />
                {own.length > 1 && (
                  <IconButton
                    label={tr(`${status.name}的操作`, `${status.name} actions`)}
                    onClick={(event) => {
                      const anchor = event.currentTarget;
                      openMenu({
                        anchor,
                        placeholder: status.name,
                        items: [
                          ...(index > 0
                            ? [
                                {
                                  key: "up",
                                  label: tr("上移", "Move up"),
                                  run: () => moveTo(status, own[index - 1]),
                                },
                              ]
                            : []),
                          ...(index < own.length - 1
                            ? [
                                {
                                  key: "down",
                                  label: tr("下移", "Move down"),
                                  run: () => moveTo(status, own[index + 1]),
                                },
                              ]
                            : []),
                          {
                            key: "delete",
                            label: tr("删除", "Delete"),
                            run: () => void removeStatus(project, status, anchor),
                          },
                        ],
                      });
                    }}
                  >
                    <Ellipsis />
                  </IconButton>
                )}
              </div>
            ))}
            {adding === phase && (
              <AddLine
                label={tr("状态名称", "Status name")}
                autoFocus
                onLeave={() => setAdding(null)}
                add={async (name) => {
                  const last = own.at(-1);
                  await write("status.create", {
                    project: project.id,
                    name,
                    phase,
                    ...(last && { position: statuses.indexOf(last) + 1 }),
                  });
                  setAdding(null);
                }}
              />
            )}
          </section>
        );
      })}
    </div>
  );
}

/** 仍有任务使用时，先选把它们移到哪个状态。 */
async function removeStatus(project: Project, status: StatusRef, anchor: Element, moveTo?: string) {
  try {
    const { affectedViews } = await write("status.delete", {
      project: project.id,
      status: status.id,
      ...(moveTo && { moveTo }),
    });
    if (affectedViews.length) {
      const names = list(affectedViews.map((v) => v.name));
      toast(
        tr(
          `需要修改引用它的视图：${names}`,
          `These views use the deleted status and need editing: ${names}`,
        ),
        true,
      );
    }
  } catch (error) {
    const candidates =
      error instanceof ApiError && error.failure.code === "invalid_input"
        ? error.failure.facts.candidates
        : null;
    if (moveTo || !candidates?.length) return attempt(() => Promise.reject(error));
    openMenu({
      anchor,
      placeholder: tr(`把“${status.name}”的任务移到`, `Move “${status.name}” issues to`),
      items: candidates.map((name) => ({
        key: name,
        label: name,
        icon: <PhaseIcon phase={status.phase} />,
        run: () => void removeStatus(project, status, anchor, name),
      })),
    });
  }
}
