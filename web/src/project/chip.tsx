import { useRead } from "../lib/api.ts";
import { ObjectIcon } from "../ui/object-icon.tsx";

/** 项目的图标和名称。各处都这样写项目，不用短码。 */
export function ProjectName({ id, fallback }: { id: string; fallback?: string }) {
  const { data: projects } = useRead("project.list", {});
  const project = projects?.find((p) => p.id === id);
  return (
    <>
      <ObjectIcon kind="project" of={project} /> {project?.name ?? fallback}
    </>
  );
}

export const ProjectChip = ({ id, name }: { id: string; name?: string }) => (
  <span className="chip project">
    <ProjectName id={id} {...(name !== undefined && { fallback: name })} />
  </span>
);
