import { Archive, ArchiveRestore, Ellipsis, GripVertical, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Phase, Project, ReviewMode, StatusRef } from "../../../../src/contract/index.ts";
import { ApiError, useRead, write } from "../../lib/api.ts";
import { list, tr } from "../../lib/i18n.ts";
import { PHASES, REVIEW_MODES } from "../../lib/names.ts";
import { updateProject } from "../../project/fields.tsx";
import { AddLine, Choice, IconButton, Inline } from "../../ui/controls.tsx";
import { PhaseIcon } from "../../ui/icons.tsx";
import { attempt, openMenu, toast } from "../../ui/overlay.tsx";
import { Failed, Page } from "../../ui/page.tsx";

export function ProjectSettings({ project: key }: { project: string }) {
  const { data: project, error } = useRead("project.get", { project: key });
  if (!project) return <Failed error={error} />;
  return (
    <Page
      title={project.name}
      actions={
        project.archivedAt ? (
          <button
            type="button"
            className="quiet"
            onClick={() => void attempt(() => write("project.restore", { project: project.id }))}
          >
            <ArchiveRestore /> {tr("恢复项目", "Restore project")}
          </button>
        ) : (
          <button
            type="button"
            className="quiet"
            onClick={() =>
              void attempt(async () => {
                await write("project.archive", { project: project.id });
                navigate("/archive/projects");
              })
            }
          >
            <Archive /> {tr("归档项目", "Archive project")}
          </button>
        )
      }
    >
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
  const { data: used } = useRead("issue.groups", {
    filter: { field: "project", op: "in", values: [project.id] },
    groupBy: { field: "status" },
  });
  const countOf = ({ id }: StatusRef) => used?.groups.find(({ key }) => key === id)?.count;
  const listOf = ({ id }: StatusRef) => {
    const filter = { all: [{ field: "status", op: "in", values: [id] }] };
    return `/project/${project.key}/issues?q=${encodeURIComponent(JSON.stringify({ filter, display: { ended: "all" } }))}`;
  };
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
                <Link className="ratio" href={listOf(status)}>
                  {countOf(status)}
                </Link>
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
