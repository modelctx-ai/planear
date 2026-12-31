---

name: plan
description: Break a goal down into projects, issues and dependencies in Signal. Use when the user says "break this down", "create a project" or "plan this".
---

# Break work down

1. Search before creating. Find projects with `project_list`, and search existing issues, documents and discussions with `search`. If the goal is the same, add to the existing record.
2. Use `project_create` only when no project fits. In `goal`, write an outcome that can be judged as met or not. When the work involves code, set `repositories` so that whoever claims an issue knows where to work.
3. Create issues only for work that can be reviewed on its own. Break it down further if one session cannot finish it. Put steps that take a few minutes in the description.
4. Every issue needs three things:
   - Title: what to do, not how.
   - Description: background, boundaries and relevant links. Write external documents and issues as `[title](URL)` with the actual title you read. Assume whoever picks it up has not seen this conversation.
   - Acceptance criteria: a list that can be checked item by item.
5. Choose the right relation:

| Fact                                                | Use                                                                                                                                    |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| It is part of a larger issue                        | `parent`                                                                                                                               |
| It must wait for another issue to be done           | `dependencies`                                                                                                                         |
| It must wait for a specific result of another issue | `field` and `equals` in `dependencies`, with the field and its possible values stated in the acceptance criteria of the upstream issue |
| It is only related                                  | `related`                                                                                                                              |

6. Check existing labels with `label_list` first. Status, assignee and blocking have their own fields, so do not create labels that mean the same.
7. Write plans or conventions shared by several issues as a document with `document_create`, and mention the issue identifiers in its body so that those issues list it. Do not repeat it in every description.
8. When the goal is reached in stages, create milestones with `milestone_create` and fill in `milestone` when creating issues. If the user said what should be done soon and the project has a team, fill in `cycle`, where `current` is the current cycle. Otherwise leave it empty. If the team has no current cycle, you can create one with `cycle_create`, and tell the user its start and end dates.
9. Leave the assignee empty when it is unclear who should do it. Any free agent can claim it. Within the same priority, issues are claimed in manual order, which you set with `issue_reorder`.
10. When two issues are about the same thing, use `issue_mark_duplicate` to point to the one to keep. If an issue is in the wrong project, use `issue_move` and do not recreate it. Use `issue_update_many` to make the same change to several issues.

To tell the user where a project stands, post an update with `project_update_create`, giving its health, progress and risks.

When done, check the result with `issue_list`, and give the user the identifiers, the order, and what can be started now.
