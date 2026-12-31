import type { DependencyCondition, Issue } from "../../../src/contract/index.ts";
import { read, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import type { Menu } from "../ui/overlay.tsx";
import { attempt, toast } from "../ui/overlay.tsx";
import { change, common, listOf, type Targets, updateIssue } from "./change.ts";
import { issueMenu } from "./pick.tsx";

/** 任务之间的关系：选另一条任务的菜单。 */

const inputOf = (condition: DependencyCondition) => ({
  upstream: condition.upstream.id,
  ...(condition.field !== null &&
    condition.equals !== null && { field: condition.field, equals: condition.equals }),
});
/** 让 issue 等待 upstream 完成，原有条件不变。 */
export const wait = (issue: Issue, upstream: Issue) =>
  attempt(async () => {
    const { dependencies, version } = await read("issue.get", { issue: issue.id });
    const conditions = [...dependencies.conditions.map(inputOf), { upstream: upstream.id }];
    await write("issue.update", {
      issue: issue.id,
      version,
      dependencies: { mode: dependencies.mode, conditions },
    });
  });

export const blockedByMenu = (issue: Issue): Menu =>
  issueMenu(tr("要等哪条任务", "Which issue must finish first"), (other) => wait(issue, other), {
    except: [issue],
    hint: "M B",
  });
export const blocksMenu = (issue: Issue): Menu =>
  issueMenu(tr("哪条任务在等它", "Which issue is waiting for it"), (other) => wait(other, issue), {
    except: [issue],
    hint: "M X",
  });
export const relatedMenu = (issue: Issue): Menu =>
  issueMenu(
    tr("相关任务", "Related issue"),
    async (other) => {
      const { related } = await read("issue.get", { issue: issue.id });
      return updateIssue(issue, { related: [...related.map((r) => r.id), other.id] });
    },
    { except: [issue], hint: "M R" },
  );
export const duplicateMenu = (issue: Issue): Menu =>
  issueMenu(
    tr("与哪条重复，保留那条", "Duplicate of, the one to keep"),
    async (other) => {
      await write("issue.mark_duplicate", { issue: issue.id, duplicateOf: other.id });
      toast(
        tr(
          `${issue.identifier} 已标为与 ${other.identifier} 重复`,
          `Marked ${issue.identifier} as a duplicate of ${other.identifier}`,
        ),
      );
    },
    { except: [issue], hint: "M M" },
  );
export function parentMenu(issues: Targets): Menu {
  const current = common(issues, (issue) => issue.parentId);
  return issueMenu(
    tr("设父任务", "Set parent issue"),
    (parent) => change(issues, { parent: parent.id }),
    {
      except: listOf(issues),
      ...(current !== null && {
        none: {
          label: tr("无父任务", "No parent issue"),
          run: () => void change(issues, { parent: null }),
        },
      }),
    },
  );
}
