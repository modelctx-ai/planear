---

name: review
description: Review a delivery in Signal and accept or reject it. Use when the user says "review this" or "review WEB-42".
---

# Review a delivery

The argument is an issue identifier. Without one, use `issue_list` with the condition `{"field":"pending_review","op":"is","value":true}` to find deliveries to review.

1. Read the issue with `issue_get`. When `reviewMode.effective` is `human`, only a human can review it. Tell the user to do it in the web app, then stop.
2. You cannot review a delivery made by this session. You would get `self_review`.
3. Check the latest delivery against each acceptance criterion. Open the evidence and run whatever can be run. Do not rely on the note alone.
4. If `answersChangedSince` is true, a human changed an answer after the delivery. Check that the work still fits.
5. Look at `awaits` in `dependents`: are the result fields that downstream issues wait for filled in, and are the values true?
6. Give your conclusion:
   - Everything is met: `review_accept`, with what you verified in `note`. You can add missing result fields, but not overwrite existing ones.
   - Something is not met: `review_reject`, with each shortfall and what would pass in `reason`.

Do not accept when you are unsure whether a criterion is met. Write your doubts with `comment_create`.
