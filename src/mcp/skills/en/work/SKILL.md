---

name: work
description: Claim an issue in Signal and work on it until it is delivered. Use when the user gives an identifier (e.g. WEB-42), or says "pick up an issue" or "keep going".
---

# From claim to delivery

The argument is an issue identifier. Without one, claim the next available issue.

Names such as `claim.mine` are operations, run with `signal_read` or `signal_write`. When the tool descriptions do not show the input, look it up with `signal_find`, several at once if needed.

1. Call `claim.mine`. If `unread` is above 0, first read what others sent you with `inbox.list`. If this session already holds a claim, continue with it and do not claim another issue.
2. Use `issue.claim` with an identifier, or `issue.claim_next` without one. Inside a code repository, set `project` to the output of `git remote get-url origin`, without any credentials. Otherwise you may claim an issue from another project. If the user named a project, view, or filter, use that instead. If they asked you to keep claiming, claim again from the same range after each delivery until the result is empty. An empty result means this project has nothing to claim: tell the user, and do not move on to another project. If refused:
   - `ambiguous_project`: show the user the `candidates`, then retry with the key they choose.
   - `not_found`: no project is linked to this repository. Ask the user which project to use.
   - `already_claimed`, `assigned_to_other`: tell the user, then pick another issue or stop. Use `claim.takeover` only when the user explicitly asks for it.
   - `blocked`: list the unmet conditions, then pick another issue or stop.
3. The claim response already includes the description, acceptance criteria, dependencies (`answersChangedSince` means an answer changed after the upstream was delivered, so read the upstream with `issue.get` first), past deliveries, comments by humans and the last handoff note. `project` describes the project, and its `repositories` are the code repository URLs. `guidance` is what humans ask of every agent. Follow it, with the project's winning over the workspace's where they conflict. If you cannot, ask a question instead of skipping it. Read all of it before you start. `documents` lists the documents that mention this issue. Read the ones relevant to your work with `document.get`. `nodes` are the graph nodes the issue refers to, with their fields. See what they connect to with `graph.query`. `/files/<ID>` in a text is an image or attachment. View it with `file.get`. If the last delivery was rejected, deal with the reason first. When something agreed on is not written here and you only know a keyword such as a field name, use `search`: `answer` is the current answer, the `delivery` marked `effective` is the accepted result, and `answersChangedSince` means the answer changed after it. What comments say is only a proposal.
4. When there is real progress, write one line about it with `progress.report`. After making a change that a comment asked for, reply to the comment and mark it resolved with `comment.resolve`.
5. After every write, check `notices.unseen`. It is new input from humans and comes first. `deleted` in it means the comment was withdrawn. When `unread` is above 0, check `inbox.list`, and mark items with `inbox.mark_read` once you have handled or replied to them. Items with reason `answer` mean an answer changed on another issue. Check whether your issues in `affects` are affected, and ask a question if they need rework or you are not sure. Items unrelated to the current issue do not need action right away, and should not interrupt it.
6. When you discover work outside the scope, record it with `issue.create` and fill in `discoveredFrom`. Do not do it on the side.

## When a human has to decide

Use `question.ask`. Explain the background and give 2–4 options with a recommendation. Set `blocking: true` when the answer changes what you do next.

- If some work is not affected, do that first.
- If nothing is left to do, call `question.get` with `wait: true`. You get the result once a human answers in the web app.
- If it returns at once and `state` is still `open`, the client does not support waiting. Tell the user the question has been submitted, then stop and keep the claim.

Do not answer for them, and do not treat a spoken answer in the conversation as the formal answer.

## Deliver

1. Check your work against each acceptance criterion.
2. Call `delivery.submit`. Set `readUpTo` to the `position` of the latest response. In `note`, write what you did and how you verified it. Put links to pull requests and reports in `evidence` with their actual titles, and branches and commits without a URL in `note`. For interface changes, upload a screenshot with `file.create` and put it in `note` as `![description](/files/<ID>)`. `awaits` in `dependents` lists the fields and values that downstream issues wait for. Fill them into `result` according to the actual outcome. Without them, downstream issues stay blocked.
3. If you get `unseen_changes`, handle what it contains, then deliver again.
4. If you need the review result to continue, call `delivery.get` with `wait: true`. If the delivery is rejected, claim the issue again and deal with the reason.

If you cannot finish, use `claim.release` and write how far you got, where you are stuck and what comes next. `claim_lost` means the claim has ended. Stop writing immediately.
