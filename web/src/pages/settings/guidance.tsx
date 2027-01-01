import { History } from "lucide-react";
import { Editable } from "../../common/editable.tsx";
import { Markdown } from "../../common/markdown.tsx";
import { openVersions } from "../../common/versions.tsx";
import { useRead, write } from "../../lib/api.ts";
import { tr } from "../../lib/i18n.ts";
import { IconButton } from "../../ui/controls.tsx";
import { attempt } from "../../ui/overlay.tsx";
import { Failed, Page } from "../../ui/page.tsx";

const NAME = tr("给 Agent 的说明", "Guidance for agents");

/** 工作空间的一份，规则见 docs/design/guidance.md。 */
export function WorkspaceGuidance() {
  const { data: workspace, error } = useRead("workspace.get", {});
  if (!workspace) return <Failed error={error} />;
  const save = (guidance: string) => write("workspace.update", { guidance });
  return <Guidance id="workspace" body={workspace.guidance} version={0} save={save} />;
}

/** 领取时两份一起发给 Agent，因此工作空间的那份也能在这里看到。 */
export function ProjectGuidance({ project: key }: { project: string }) {
  const { data: project, error } = useRead("project.get", { project: key });
  const { data: workspace } = useRead("workspace.get", {});
  if (!project || !workspace) return <Failed error={error} />;
  return (
    <Guidance
      id={project.id}
      parent={{ href: `/settings/project/${project.key}`, name: project.name }}
      shared={workspace.guidance}
      body={project.guidance}
      version={project.version}
      save={(guidance, version) =>
        write("project.update", { project: project.id, version, guidance })
      }
    />
  );
}

function Guidance({
  id,
  parent,
  shared,
  body,
  version,
  save,
}: {
  id: string;
  parent?: { href: string; name: string };
  shared?: string;
  body: string;
  version: number;
  save: (body: string, version: number) => Promise<unknown>;
}) {
  const openHistory = () =>
    attempt(() =>
      openVersions({
        id,
        heading: NAME,
        body,
        restore: (earlier) => save(earlier.body, version),
      }),
    );
  return (
    <Page
      title={NAME}
      {...(parent && { parent })}
      actions={
        <IconButton label={tr("历史版本", "Version history")} onClick={() => void openHistory()}>
          <History />
        </IconButton>
      }
    >
      {shared && (
        <details className="card guidance shared">
          <summary>{tr("工作空间", "Workspace")}</summary>
          <Markdown text={shared} />
        </details>
      )}
      <div className="card guidance">
        <Editable label={tr("说明", "Guidance")} value={body} version={version} save={save} />
      </div>
    </Page>
  );
}
