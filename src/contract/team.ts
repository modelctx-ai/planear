import { z } from "zod";
import { Cycle } from "./cycle.ts";
import { type Definition, define, deleted, MemberKey, ShortKey, TeamKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { MemberRef, TeamRef } from "./types.ts";

export const Team = TeamRef.extend({
  description: z.string(),
  members: z.array(MemberRef),
  currentCycle: Cycle.nullable(),
});
export type Team = z.infer<typeof Team>;

const TeamResult = z.object({ team: Team });

export const teamOperations = {
  "team.create": define(
    tr("新建团队", "Create a team"),
    z.object({
      key: ShortKey,
      name: text,
      description: z.string().default(""),
      members: z.array(MemberKey).default(["me"]),
    }),
    TeamResult,
  ),

  "team.update": define(
    tr("修改团队或增减成员", "Update a team, or add and remove members"),
    z.object({
      team: TeamKey,
      key: ShortKey.optional(),
      name: text.optional(),
      description: z.string().optional(),
      addMembers: z.array(MemberKey).default([]),
      removeMembers: z.array(MemberKey).default([]),
    }),
    TeamResult,
  ),

  "team.delete": define(
    tr("删除没有项目和周期的团队", "Delete a team that has no projects or cycles"),
    z.object({ team: TeamKey }),
    deleted,
  ),
} as const satisfies Record<string, Definition>;

export const teamQueries = {
  "team.list": define(
    tr("团队、成员与当前周期", "List teams with their members and current cycle"),
    z.object({
      mine: z.boolean().default(false).describe(tr("只看我所在的团队", "Only teams I belong to")),
    }),
    z.array(Team),
  ),
} as const satisfies Record<string, Definition>;
