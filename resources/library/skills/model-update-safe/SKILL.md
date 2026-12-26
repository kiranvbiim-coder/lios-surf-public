---
name: model-update-safe
description: Update an existing spreadsheet model with new period data without overwriting formulas, earlier periods or the model's structure, and show every change. Use for quarterly model updates and roll-forwards.
---
# Safe model update

1. **Copy first.** Never edit the original; write the updated model as a new file with a date in the name.
2. **Map the model**: list the sheets, the input cells (typed values), the formula cells, the period columns, the checks. Note the colour convention if there is one.
3. **Change only inputs for the new period**: add new actuals in the new period's input cells. Do not overwrite any earlier period. Do not change a formula. Do not move, add or delete rows or columns unless the plan says so.
4. **Each new figure** gets a source row (`source-ledger`): the filing or release, page, and date.
5. **Recompute and check**: balance sheet balances, cash ties, subtotals equal reported totals, sign conventions hold. Report each check.
6. **Change log** (`model-changes.md`): cell | old | new | source. Highlight changed cells in the workbook. List cells you were unsure about.
7. If a reported figure does not fit the model (a new line item, a restatement), stop and ask. Do not force it in.
8. Report forecast changes separately from actuals, and say which assumptions were left as they were.
