---
name: dataroom-inconsistency
description: Read a folder of deal documents and list contradictions between them (numbers, dates, names, terms, definitions). Use for due diligence on a data room, CIM or contract set.
---
# Data room inconsistency finder

1. **Inventory**: list every file, type, date, what it covers. List files you could not read and why (this goes in "Not covered").
2. **Extract** key facts per file: parties and names, dates, financial figures and periods, share counts, debt terms, key contract terms, headcount, customer names and shares, legal claims.
3. **Compare** each fact across files. Record: topic | file A (page, wording) | file B (page, wording) | difference | possible explanation (time difference, definition, error) | question to ask.
4. Rank: **critical** (changes value or legality), **important**, **minor**.
5. **Gaps**: documents that are referred to but not in the folder; schedules and exhibits missing; unsigned drafts.
6. Output `inconsistencies.md`, then a short list of questions for the seller or management, grouped by owner.
Do not decide who is right. Say what each document says.
