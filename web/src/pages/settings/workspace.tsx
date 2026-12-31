import { type ReactNode, useState } from "react";
import { useRead, write } from "../../lib/api.ts";
import { LANGUAGES, type Language, language, setLanguage, tr } from "../../lib/i18n.ts";
import { LINK_TARGETS, type LinkTarget, linkTarget, setLinkTarget } from "../../lib/links.ts";
import { applyTheme, currentTheme, THEMES, type Theme } from "../../lib/theme.ts";
import { Inline, Segments } from "../../ui/controls.tsx";
import { Failed, Page } from "../../ui/page.tsx";

export function WorkspaceSettings() {
  const { data: workspace, error } = useRead("workspace.get", {});
  const [theme, setTheme] = useState(currentTheme);
  const [target, setTarget] = useState(linkTarget);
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
      <h2>{tr("正文中的站内链接", "Links to Signal in text")}</h2>
      <Segments
        options={
          Object.fromEntries(
            Object.entries(LINK_TARGETS).map(([key, name]) => [key, [name, null] as const]),
          ) as Record<LinkTarget, readonly [string, ReactNode]>
        }
        value={target}
        onChange={(next) => {
          setLinkTarget(next);
          setTarget(next);
        }}
      />
    </Page>
  );
}
