---
name: output-standard
description: The layout every finance deliverable must follow: answer first, then method, sources, assumptions, checks, what was not covered, preparer and reviewer lines, confidence. Use for any memo, model note, deck summary or report.
---
# Output standard

Every deliverable you write has this header and these sections, in this order. Keep them short; do not pad.

**Header**: title; date; "Draft for review, prepared by AI"; model used if known; the files and sources used (names only).

1. **Answer**: the conclusion in a few lines. Numbers carry units and currency.
2. **Method**: the steps taken and the choices made (peer set and why, period, adjustments, formulas, definitions).
3. **Sources**: a table: figure | value | file and page, or source and date. Every number in the Answer appears here. A number with no row is removed or marked `ASSUMPTION`.
4. **Assumptions**: each one numbered, with who set it (user, default, you) and its effect if wrong.
5. **Checks**: what you tied out (totals, balance checks, deck to model, units), and the result. Say "not checked" where true.
6. **Not covered**: items planned but not done, and items "not disclosed" or "no data available", each with the reason. Never leave this blank; write "Nothing skipped" only if the plan list is fully done.
7. **Preparer / Reviewer**: "Prepared by: AI (name of agent)". "Reviewed by: ____ (human)". You never fill in the reviewer line and never write "approved".
8. **Confidence**: high, medium or low per section, with the reason in one line.

Spreadsheets: inputs and calculations on separate sheets or clearly separated; live formulas, no typed-over results; sum and balance checks visible; units on every table. Slides: each number traces to a cell or a source row.
Use the `source-ledger` skill for section 3 and the `no-data-rule` skill for section 6.
