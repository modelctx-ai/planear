import { GitBranch, Plus, X } from "lucide-react";
import type { Project } from "../../../src/contract/index.ts";
import { readLink } from "../../../src/contract/link-target.ts";
import { TextLink } from "../common/links.tsx";
import { write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { IconButton } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { openDialog } from "../ui/overlay.tsx";
import { updateProject } from "./fields.tsx";

const nameOf = (url: string) => {
  const { host, pathname } = new URL(url);
  return readLink(url)?.title ?? `${host}${pathname}`;
};

export function Repositories({ project }: { project: Project }) {
  const { repositories } = project;
  return (
    <section>
      <h3>
        {tr("仓库", "Repositories")}
        <IconButton label={tr("添加仓库", "Add repository")} onClick={() => addRepository(project)}>
          <Plus />
        </IconButton>
      </h3>
      {repositories.map((url) => (
        <div key={url} className="condition">
          <TextLink href={url} className="ref" title={url} icon={<GitBranch />}>
            {nameOf(url)}
          </TextLink>
          <IconButton
            label={tr("移除仓库", "Remove repository")}
            onClick={() =>
              void updateProject(project, { repositories: repositories.filter((u) => u !== url) })
            }
          >
            <X />
          </IconButton>
        </div>
      ))}
    </section>
  );
}

const addRepository = (project: Project) =>
  openDialog(
    <Dialog
      title={tr("添加仓库", "Add repository")}
      submit={tr("添加", "Add")}
      onSubmit={(form) =>
        write("project.update", {
          project: project.id,
          version: project.version,
          repositories: [...project.repositories, textOf(form, "url")],
        })
      }
    >
      <input
        name="url"
        required
        data-focus
        aria-label={tr("仓库地址", "Repository URL")}
        placeholder="https://github.com/owner/repo"
      />
    </Dialog>,
  );
