---
name: consistency-tie-out
description: Check that numbers agree across the model, deck, memo and tables, and across periods, units and definitions. Use as the last step before showing any multi-file deliverable.
---
# Consistency tie-out

Inputs: every file produced in the run, plus the source files.
Steps:
1. List every number that appears in more than one place (revenue, EBITDA, net debt, share count, price date, multiples, growth rates, dates, names of peers).
2. For each, compare across files and sources. Record: figure | place A | place B | match? | difference.
3. Check **definitions**: same EBITDA definition, same period end, same currency, same units (thousands vs millions), same share count basis (basic vs diluted), same date for prices.
4. Check **arithmetic**: totals sum, percentages recompute, chart values equal table values, footnotes match their slide.
5. Check **labels**: units and currency on every table, period headers, source footnotes present.
6. Check **text vs numbers**: a sentence saying "grew 12%" must match the table.
7. Output `tie-out.md`: a table of every mismatch with severity (blocks use / fix before sending / cosmetic) and where to fix. State how many items were checked and that nothing outside the files was checked.
Do not change the files yourself. Report only.
