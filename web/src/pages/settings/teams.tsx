import { Ellipsis, Plus, RefreshCw, UserPlus, UsersRound, X } from "lucide-react";
import { nextCycle } from "../../../../src/contract/day.ts";
import type { CycleSchedule, OperationInput, Team } from "../../../../src/contract/index.ts";
import { memberItems } from "../../common/choices.tsx";
import { useRead, write } from "../../lib/api.ts";
import { today } from "../../lib/date.ts";
import { plural, REGION, tr } from "../../lib/i18n.ts";
import { createTeam } from "../../team/create.tsx";
import { invitePeople } from "../../team/invite.tsx";
import { Avatar, KindTag, Time } from "../../ui/bits.tsx";
import { Choice, IconButton, Inline, Switch } from "../../ui/controls.tsx";
import { LookButton } from "../../ui/object-icon.tsx";
import { attempt, openMenu } from "../../ui/overlay.tsx";
import { Empty, Failed, Page } from "../../ui/page.tsx";

export function TeamSettings() {
  const { data: teams, error } = useRead("team.list", {});
  const create = () => createTeam(() => {});
  return (
    <Page
      title={tr("团队", "Teams")}
      actions={
        <button type="button" className="quiet" onClick={create}>
          <Plus /> {tr("新建团队", "New team")}
        </button>
      }
    >
      <Failed error={error} />
      {teams?.length === 0 && (
        <Empty icon={<UsersRound />} action={{ name: tr("新建团队", "New team"), run: create }}>
          {tr("没有团队", "No teams")}
        </Empty>
      )}
      {teams?.map((team) => (
        <TeamCard key={team.id} team={team} />
      ))}
    </Page>
  );
}

function TeamCard({ team }: { team: Team }) {
  const update = (change: Omit<OperationInput<"team.update">, "team">) =>
    write("team.update", { team: team.id, ...change });
  const { data: me } = useRead("member.me", {});
  const addMember = (anchor: Element) =>
    attempt(async () => {
      const items = await memberItems(undefined, (id) => {
        if (id) void attempt(() => update({ addMembers: [id] }));
      });
      const joined = new Set(team.members.map((m) => m.id));
      openMenu({
        anchor,
        placeholder: tr("添加成员", "Add member"),
        items: [
          ...items.filter(({ key }) => key && !joined.has(key)),
          ...(me?.admin
            ? [
                {
                  key: "invite",
                  icon: <UserPlus />,
                  label: tr("邀请新成员", "Invite someone new"),
                  run: () => void invitePeople(team.id),
                },
              ]
            : []),
        ],
      });
    });
  return (
    <section aria-label={team.name}>
      <div className="line heading">
        <LookButton kind="team" of={team} save={(look) => attempt(() => update(look))} />
        <Inline
          label={tr("团队名称", "Team name")}
          value={team.name}
          required
          save={(name) => update({ name })}
        />
        <span className="grow" />
        <Inline
          label={tr("团队短码", "Team identifier")}
          value={team.key}
          required
          save={(key) => update({ key: key.toUpperCase() })}
        />
        <IconButton
          label={tr("添加成员", "Add member")}
          onClick={(event) => void addMember(event.currentTarget)}
        >
          <Plus />
        </IconButton>
        <IconButton
          label={tr(`${team.name}的操作`, `${team.name} actions`)}
          onClick={(event) =>
            openMenu({
              anchor: event.currentTarget,
              placeholder: team.name,
              items: [
                {
                  key: "delete",
                  label: tr("删除团队", "Delete team"),
                  run: () => void attempt(() => write("team.delete", { team: team.id })),
                },
              ],
            })
          }
        >
          <Ellipsis />
        </IconButton>
      </div>
      <div className="card">
        {team.members.map((member) => (
          <div key={member.id} className="line">
            <Avatar member={member} />
            <span className="truncate">{member.name}</span>
            <KindTag member={member} />
            <span className="grow" />
            <IconButton
              label={tr(`移出${member.name}`, `Remove ${member.name}`)}
              onClick={() => void attempt(() => update({ removeMembers: [member.id] }))}
            >
              <X />
            </IconButton>
          </div>
        ))}
      </div>
      <div className="card">
        <Switch
          label={tr("预估", "Estimates")}
          checked={team.estimates}
          onChange={(estimates) => void attempt(() => update({ estimates }))}
        />
      </div>
      <Schedule
        team={team.id}
        value={team.cycleSchedule}
        save={(cycleSchedule) => void attempt(() => update({ cycleSchedule }))}
      />
    </section>
  );
}

/** 接下来三个周期的日期，已经建好的照实列出，其余按排期推算。 */
function Ahead({ team, schedule }: { team: string; schedule: CycleSchedule }) {
  const { data: cycles } = useRead("cycle.list", { team });
  if (!cycles) return null;
  const all: { startsOn: string; endsOn: string }[] = [...cycles];
  const ahead = () => all.filter(({ startsOn }) => startsOn > today());
  while (ahead().length < 3) all.push(nextCycle(schedule, today(), all.at(-1)?.endsOn));
  return (
    <div className="line ahead">
      {ahead()
        .slice(0, 3)
        .map((cycle) => (
          <span key={cycle.startsOn}>
            <RefreshCw /> <Time at={cycle.startsOn} date /> – <Time at={cycle.endsOn} date />
          </span>
        ))}
    </div>
  );
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);
const weeksName = (weeks: number) => tr(`${weeks} 周`, plural(weeks, "week"));
/** 2024 年 1 月 1 日是周一。 */
const dayName = (day: number) =>
  new Date(2024, 0, day).toLocaleDateString(REGION, { weekday: "long" });

/** 周期自动排期。 */
function Schedule({
  team,
  value,
  save,
}: {
  team: string;
  value: CycleSchedule | null;
  save: (value: CycleSchedule | null) => void;
}) {
  const choice = (
    label: string,
    field: Exclude<keyof CycleSchedule, "collect">,
    options: number[],
    name: (value: number) => string,
  ) =>
    value && (
      <Choice
        label={label}
        value={String(value[field])}
        options={options.map((option) => [String(option), name(option)])}
        onChange={(next) => save({ ...value, [field]: Number(next) })}
      />
    );
  return (
    <div className="card">
      <Switch
        label={tr("自动排周期", "Schedule cycles automatically")}
        checked={value !== null}
        onChange={(on) =>
          save(on ? { weeks: 2, startDay: 1, cooldownWeeks: 0, upcoming: 2, collect: false } : null)
        }
      />
      {choice(tr("时长", "Duration"), "weeks", range(1, 8), weeksName)}
      {choice(tr("开始于", "Starts on"), "startDay", range(1, 7), dayName)}
      {choice(tr("周期之间空出", "Cooldown"), "cooldownWeeks", range(0, 4), (weeks) =>
        weeks ? weeksName(weeks) : tr("不空", "None"),
      )}
      {choice(tr("提前排出", "Upcoming cycles"), "upcoming", range(1, 15), (count) =>
        tr(`${count} 个`, String(count)),
      )}
      {value && (
        <Switch
          label={tr("开工和完成的任务自动放入", "Add started and completed issues")}
          checked={value.collect}
          onChange={(collect) => save({ ...value, collect })}
        />
      )}
      {value && <Ahead team={team} schedule={value} />}
    </div>
  );
}
