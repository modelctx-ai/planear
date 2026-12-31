import { X } from "lucide-react";
import type { ProjectFilter } from "../../../src/contract/index.ts";
import { read, useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { Dot, labelColor } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { attempt, type MenuItem, openMenu } from "../ui/overlay.tsx";
import { type Fixed, valueName } from "./cells.tsx";
import { fieldItems, PROJECT_FIELDS } from "./fields.tsx";
import type { Update } from "./query.ts";

const FILTERS = { ...PROJECT_FIELDS, label: tr("标签", "Labels") } as const;
type FilterField = keyof typeof FILTERS;

export const openFilter = (filter: ProjectFilter, update: Update, anchor: Element) =>
  openMenu({
    anchor,
    placeholder: tr("筛选", "Filter"),
    items: (Object.keys(FILTERS) as FilterField[]).map((field) => ({
      key: field,
      label: FILTERS[field],
      run: () => void openFilterValues(field, filter, update, anchor),
    })),
  });

async function filterItems(field: FilterField): Promise<Omit<MenuItem, "run">[]> {
  if (field !== "label") {
    const items = await fieldItems(
      field,
      () => false,
      () => {},
    );
    return items.map((item) => ({ ...item, key: item.key || "none" }));
  }
  const labels = await read("label.list", {});
  return [
    { key: "none", label: tr("无标签", "No labels") },
    ...labels.map((label) => ({
      key: label.id,
      label: label.group ? `${label.group.name} / ${label.name}` : label.name,
      icon: <Dot color={labelColor(label)} />,
    })),
  ];
}

/** 选一个值后菜单立即重开，可继续勾选。取值只读一次，否则读取期间按下的 Esc 会失效。 */
const openFilterValues = (
  field: FilterField,
  filter: ProjectFilter,
  update: Update,
  anchor: Element,
) =>
  attempt(async () => {
    const items = await filterItems(field);
    const show = (current: ProjectFilter) => {
      const chosen: string[] = current[field];
      openMenu({
        anchor,
        placeholder: FILTERS[field],
        items: items.map((item) => ({
          ...item,
          selected: chosen.includes(item.key),
          run: () => {
            const keys = chosen.includes(item.key)
              ? chosen.filter((key) => key !== item.key)
              : [...chosen, item.key];
            const next = { ...current, [field]: keys };
            update({ filter: next });
            show(next);
          },
        })),
      });
    };
    show(filter);
  });

export function ProjectFilters({ filter, update }: { filter: ProjectFilter; update: Update }) {
  const { data: members = [] } = useRead("member.list", {});
  const { data: teams = [] } = useRead("team.list", {});
  const { data: labels = [] } = useRead("label.list", {});
  const chosen = (Object.keys(FILTERS) as FilterField[]).filter((field) => filter[field].length);
  if (!chosen.length) return null;
  const nameOf = (field: FilterField, key: string) => {
    const own = { lead: members, team: teams, label: labels }[field as "lead"];
    if (key === "me") return tr("我", "Me");
    if (!own) return valueName(field as Fixed, key);
    return key === "none" ? tr("无", "None") : (own.find((item) => item.id === key)?.name ?? key);
  };
  return (
    <div className="filters">
      <ul aria-label={tr("筛选条件", "Filters")}>
        {chosen.map((field) => (
          <li key={field}>
            <div className="condition">
              <span className="part">{FILTERS[field]}</span>
              <button
                type="button"
                className="part"
                onClick={(event) =>
                  void openFilterValues(field, filter, update, event.currentTarget)
                }
              >
                {filter[field].map((key) => nameOf(field, key)).join(tr("、", ", "))}
              </button>
              <IconButton
                label={tr("移除条件", "Remove condition")}
                onClick={() => update({ filter: { ...filter, [field]: [] } })}
              >
                <X />
              </IconButton>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
