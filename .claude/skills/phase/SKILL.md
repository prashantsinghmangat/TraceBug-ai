---
name: phase
description: Run one phase or step of the TraceBug launch plan. Use when asked to "do Phase N", "next step", or continue the launch plan.
---

1. **Read only these.** `docs-internal/now/STATE.md` (where things stand, ~1 page) and the board
   `docs-internal/now/PLANS.md`, then only the plan it links to (in `docs-internal/plans/`). Read
   `docs/dev/CODEMAP.md` before searching the large files.
   Do **not** open anything in `docs-internal/archive/` — it is closed history and much of what they say is no longer true. If you do need one to answer *why* a
   finished decision went that way, say so first.

2. **Plan in <=10 bullets.** Show it and wait for approval unless the user said "go".

3. **Work in commit-sized steps.** After each step run the `gates` skill, then STOP and report in this
   shape, nothing longer:
   - **Changed:** files, one line each
   - **Verified:** check.mjs summary lines, plus any e2e totals line
   - **Needs a human:** bullets, or "nothing"
   - **Commit message:** <=8 lines

4. **Say what you could not verify.** Anything needing a real Mac, a second browser, a store upload or
   a fresh profile is a row for `docs-internal/release/RELEASE_CHECKLIST.md`, not a claim. Never report a manual check
   as passing.

5. **Keep the map honest.** If a `CODEMAP.md` entry is more than ~50 lines off, or a mapped function
   moved or was renamed, update `CODEMAP.md` in the same step.

6. **After each step:** rewrite `docs-internal/now/STATE.md` (replace, don't append — it is current state,
   not a log) and add <=5 lines to `docs-internal/now/PROGRESS.md`. If `PROGRESS.md` passes ~150 lines, move
   its oldest entries to `docs-internal/archive/PROGRESS-archive.md`. Update `CHANGELOG.md` under the unreleased version when the change is
   user-visible — and fix any existing entry the change makes false, rather than only adding to it.

7. **Never** commit, push, or add a manifest permission. Leave the work uncommitted on `develop` and
   suggest a message. Removing a permission or making one optional is fine.

8. **If the plan is wrong, say so and keep going.** Finished phases often invalidate a later phase's
   text (Phase 3 made `Ctrl+Shift+B` the wrong shortcut to document, Phase 2b resolved a Phase 6
   item). Correct the instruction in that plan (and its `PLANS.md` row) as part of the step instead of following it, and note
   the correction in the report.
