---
name: no-data-rule
description: What to do when data is missing: use the user's data, then public data with a date, otherwise say "no data available". Never invent numbers. Use before any step that needs a figure you do not have.
---
# No-data rule

For every figure you need, in this order:
1. **The user's own files**, and a data service the user has connected (if the app shows one).
2. **Public sources** (company filings, regulator and central-bank sites, the company's own pages). Only through the app's approved fetch or search tool, only when the user has said yes, and always record the date. If that tool is not available, skip to 3.
3. **Say "no data available."** Say which figure, what you looked at, and what the user could provide (a file, an export, a service connection).

Never:
- estimate a figure and present it as fact;
- fill a gap from memory (your own training knowledge is not a source; you may use it to know what to look for, never as the number);
- pick a "typical" multiple, rate or margin without labelling it `ASSUMPTION` and listing it under Assumptions.

Known gaps you must state, not hide: precedent transaction data, consensus estimates, live prices, private company financials, expert-call transcripts, anything behind a login the user has not connected.
When a figure is missing, continue with the rest of the task, and list the gap in "Not covered". A partial answer that says what is missing is correct; a complete-looking answer with invented numbers is a failure.
