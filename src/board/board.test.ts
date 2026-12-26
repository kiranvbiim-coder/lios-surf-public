import { test } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { show, written, type Shown } from "./compute";
import { guess, starter } from "./make";
import { amount, readTables, SheetUnread } from "./read";
import { checkBoard, type Board, type Part } from "./spec";
import { repair } from "./repair";
import { due, lastClose } from "./watch";
import { change, datedBy, inMonth, months, notCompared } from "./months";
import { fetchable, webName } from "./store";

const csv = (text: string) => readTables("money.csv", new TextEncoder().encode(text));
const BANK = `Household money
,
Name,Due date,Amount,Status,Balance
Meera Traders,10/12/2026,"42,500",Unpaid,"12,00,000"
Sagar Stores,02/11/2026,"₹1,20,000",unpaid,"12,48,300"
Nila Foods,18/12/2026,88000,Paid,"12,10,000"
Anand & Co,not yet,abc,Unpaid,
`;
const NOW = new Date(2026, 11, 25, 15).getTime();
const number = (s: Shown) => (s.type === "number" ? s.value : assert.fail(JSON.stringify(s)));

test("a sheet is read by its headings, with rupee amounts and day-first dates; a title above the headings is left out", () => {
  const [table] = csv(BANK);
  assert.deepEqual(table.headers, ["Name", "Due date", "Amount", "Status", "Balance"]);
  assert.equal(table.rows.length, 4);
  assert.equal(table.rows[1][2].value, 120000);
  assert.equal(new Date(table.rows[1][1].date!).toISOString().slice(0, 10), "2026-11-02");
  assert.equal(amount("(2,500)"), -2500);
  assert.equal(amount("1,2,3"), null, "a list of numbers is not one number");
  for (const [text, decimal, value] of [["3,90,000", ".", 390000], ["390,000", ".", 390000], ["390.000,00", ",", 390000], ["(500)", ".", -500], ["₹ 1,200", ".", 1200], ["12%", ".", 12], ["- $40.50", ".", -40.5]] as const) assert.equal(amount(text, decimal), value, text);
});

test("the column as a whole says whether the day or the month comes first", () => {
  const [table] = csv("Day,Amount\n03/04/2026,1\n12/25/2026,2\n");
  assert.equal(new Date(table.rows[0][0].date!).toISOString().slice(0, 10), "2026-03-04");
});

test("an Excel date keeps its day, and a formula gives what it last gave", () => {
  const ws = XLSX.utils.aoa_to_sheet([["When", "Amount"], [46365, 5]]);
  ws["A2"]!.z = "dd-mmm-yy";
  ws["B2"] = { t: "n", v: 7, f: "3+4" };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, ws, "S");
  const [table] = readTables("a.xlsx", new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" })));
  assert.equal(new Date(table.rows[0][0].date!).toISOString().slice(0, 10), "2026-12-09");
  assert.equal(table.rows[0][1].value, 7);
});

test("sums, newest, filters and months; rows without a number are counted, not taken as zero", () => {
  const tables = csv(BANK);
  const owed: Part = { type: "number", title: "Owed", of: { column: "amount", how: "sum", where: [{ column: "Status", test: "is", value: "unpaid" }] } };
  const got = show(owed, tables, NOW);
  assert.equal(number(got), 162500);
  assert.equal(got.type === "number" && got.from.skipped, 1, "Anand's 'abc' is left out and said so");
  assert.equal(number(show({ type: "number", title: "Late", of: { column: "Amount", how: "sum", where: [{ column: "Due date", test: "before today" }, { column: "Status", test: "is not", value: "Paid" }] } }, tables, NOW)), 162500);
  assert.equal(number(show({ type: "number", title: "Bank", of: { column: "Balance", how: "latest", by: "Due date" } }, tables, NOW)), 1210000, "the newest by date, not the last line");
  const months = show({ type: "chart", title: "By month", of: { column: "Amount", how: "sum" }, along: { column: "Due date", step: "month" }, shape: "bars" }, tables, NOW);
  assert.deepEqual(months.type === "chart" && months.points, [{ label: "Nov 26", value: 120000 }, { label: "Dec 26", value: 130500 }]);
  const table = show({ type: "table", title: "Who", columns: ["Name", "Amount"], where: [{ column: "Status", test: "is", value: "Unpaid" }], sort: { column: "Amount", down: true }, rows: 2 }, tables, NOW);
  assert.deepEqual(table.type === "table" && [table.rows.map((r) => r[0]), table.more], [["Anand & Co", "Sagar Stores"], 1]);
});

test("a column that is gone is said, with the columns there are; no number is made up", () => {
  const got = show({ type: "number", title: "x", of: { column: "Total", how: "sum" } }, csv(BANK), NOW);
  assert.equal(got.type, "broken");
  assert.deepEqual(got.type === "broken" && got.missing, { column: "Total", headers: ["Name", "Due date", "Amount", "Status", "Balance"] });
  assert.equal(number(show({ type: "number", title: "none", of: { column: "Amount", how: "sum", where: [{ column: "Name", test: "is", value: "nobody" }] } }, csv(BANK), NOW)), null);
  assert.throws(() => readTables("x.xlsx", new Uint8Array(21 * 1024 * 1024)), SheetUnread);
});

test("a first board is made from the sheet's own headings and passes its own check", () => {
  const tables = csv(BANK), roles = guess(tables)!;
  assert.deepEqual(roles, { sheet: "Sheet1", amount: "Amount", date: "Due date", name: "Name", status: "Status", balance: "Balance" });
  const board = starter("money", tables, roles, { type: "file", projectId: "p1", path: "money.csv" }, "my-money", "My money");
  assert.deepEqual(checkBoard(JSON.parse(JSON.stringify(board))), board);
  assert.deepEqual(board.parts.map((p) => p.title).slice(0, 3), ["In the bank", "Total Amount", "Owed to you"]);
  for (const part of board.parts) assert.notEqual(show(part, tables, NOW).type, "broken", part.title);
});

test("a board from anybody else is refused for anything a board does not have", () => {
  const good: Board = { v: 1, id: "a", title: "A", kind: "sheet", source: { type: "file", projectId: "p", path: "a.csv" }, parts: [{ type: "note", title: "n", text: "t" }] };
  assert.deepEqual(checkBoard(good), good);
  for (const [bad, why] of [
    [{ ...good, script: "x" }, /"script" is not something a board has/],
    [{ ...good, source: { type: "file", projectId: "p", path: "../secret" } }, /inside the folder/],
    [{ ...good, source: { type: "file", projectId: "p", path: "/etc/passwd" } }, /inside the folder/],
    [{ ...good, source: { type: "web", url: "http://x" } }, /https/],
    [{ ...good, id: "../a" }, /id has to be/],
    [{ ...good, parts: [{ type: "html", title: "h" }] }, /type has to be one of/],
    [{ ...good, parts: [{ type: "number", title: "n", of: { column: "a", how: "eval" } }] }, /how has to be one of/],
    [{ ...good, parts: [] }, /list of 1 to 24/],
  ] as const) assert.match(checkBoard(bad) as string, why);
  assert.equal(written(1248300, "money"), "₹12,48,300");
  assert.equal(written(-1500.5, "money", "$"), "−$1,501");
});

const one = (tables: ReturnType<typeof csv>, how: "sum" | "count" = "sum", column = "Amount") => show({ type: "number", title: "x", of: { column, how } }, tables, NOW);

test("a total line is never added to the lines it adds up, and that is said", () => {
  const tables = csv("Name,Amount\nRent,100\nPower,50\nSub total,150\nTotal (March),150\nGRAND TOTAL:,150\nTotal Stationers,7\n");
  const got = one(tables);
  assert.equal(number(got), 157, "a shop called Total Stationers is a line like any other");
  assert.deepEqual(got.type === "number" && got.from.notes, ["3 total lines left out"]);
  // A sum formula under the column is a total whatever it is called; a sum across a row is not.
  const ws = XLSX.utils.aoa_to_sheet([["Name", "Amount", "Both"], ["a", 1, 1], ["b", 2, 2], ["", 3, 3]]);
  ws["B4"] = { t: "n", v: 3, f: "SUM(B2:B3)" };
  ws["C2"] = { t: "n", v: 1, f: "SUM(B2:B2)" };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, ws, "S");
  const excel = readTables("a.xlsx", new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" })));
  assert.equal(number(one(excel)), 3);
  assert.equal(excel[0].totals, 1);
});

test("two currencies are not added up, and a number or date that reads two ways is asked, once", () => {
  assert.match((one(csv("Name,Amount\na,₹5\nb,$5\n")) as { why: string }).why, /holds ₹ and \$/);
  const comma = 'Name,Amount\na,"1,200"\nb,"3,400"\n';
  assert.deepEqual(one(csv(comma)), { type: "ask", column: "Amount", what: "number", example: "1,200" });
  assert.equal(number(one(readTables("m.csv", new TextEncoder().encode(comma), { Amount: { decimal: "." } }))), 4600);
  assert.equal(number(one(readTables("m.csv", new TextEncoder().encode(comma), { Amount: { decimal: "," } }))), 4.6);
  assert.equal(number(one(csv('Name,Amount\na,"₹1,200"\n'))), 1200, "rupees are written with the point");
  assert.equal(number(one(csv('Name,Amount\na,"1.200,50"\nb,"3,25"\n'))), 1203.75);
  assert.match((one(csv('Name,Amount\na,"1.200,50"\nb,"1,200.50"\n')) as { why: string }).why, /two ways/);
  const dates = "Day,Amount\n03/04/2026,1\n05/06/2026,2\n";
  const month = { type: "chart", title: "m", of: { column: "Amount", how: "sum" }, along: { column: "Day", step: "month" }, shape: "bars" } as const;
  assert.equal(show(month, csv(dates), NOW).type, "ask");
  const answered = show(month, readTables("m.csv", new TextEncoder().encode(dates), { Day: { dates: "dmy" } }), NOW);
  assert.deepEqual(answered.type === "chart" && answered.points.map((p) => p.label), ["Apr 26", "Jun 26"]);
  assert.match(checkBoard({ v: 1, id: "a", title: "A", kind: "sheet", source: { type: "file", projectId: "p", path: "a.csv" }, parts: [{ type: "number", title: "n", of: { column: "a", how: "latest" } }] }) as string, /needs "by"/);
});

test("broken cells are counted and said, never zero; headings lower down, twice or merged are handled", () => {
  const ws = XLSX.utils.aoa_to_sheet([["My shop", ""], [], ["Who", "Amount", "Amount"], ["Asha", 10, 1], ["", 20, 2], ["Ravi", 0, 3], ["Meena", 0, 4]]);
  ws["B6"] = { t: "e", v: 0x17 };
  ws["B7"] = { t: "n", f: "B4*2" } as XLSX.CellObject; // a formula whose result nobody worked out
  ws["!merges"] = [{ s: { r: 3, c: 0 }, e: { r: 4, c: 0 } }];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, ws, "S");
  const [t] = readTables("a.xlsx", new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" })));
  assert.deepEqual(t.headers, ["Who", "Amount", "Amount 2"]);
  assert.equal(t.rows[1][0].value, "Asha", "a name merged over two lines names both");
  const got = one([t]);
  assert.equal(number(got), 30);
  assert.deepEqual(got.type === "number" && got.from.notes, ["Two columns are called Amount: the first is used", "2 cells have no value (an error, or a formula without its result)"]);
});

const sumOf = (tables: ReturnType<typeof csv>, column = "Amount") => {
  const s = show({ type: "number", title: "x", of: { column, how: "sum" } }, tables, NOW);
  return s.type === "number" ? { value: s.value, ...s.from } : assert.fail(JSON.stringify(s));
};

test("a total is told by its number: with a total's name, with no name, or by a formula over the cells above", () => {
  for (const last of ["Total amount,300", "TOTAL DUE,300", ",300", "March total,300"]) assert.equal(sumOf(csv(`Item,Amount\nRent,100\nFood,200\n${last}\n`)).value, 300, last);
  // A payee called Total adds up nothing above it: counted, and said.
  const payee = sumOf(csv("Payee,Amount\nTotal,100\nShell,200\nIndian Oil,300\n"));
  assert.equal(payee.value, 600);
  assert.ok(payee.notes.includes("A line called Total is counted: it does not equal the lines above"));
  const ws = XLSX.utils.aoa_to_sheet([["Item", "Amount"], ["Rent", 100], ["Food", 200], ["All", 0], ["Rest", 0]]);
  ws["B4"] = { t: "n", v: 300, f: "B2+B3" };
  ws["B5"] = { t: "n", v: 300, f: "SUM(B2,B3)" };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, ws, "S");
  assert.equal(sumOf(readTables("a.xlsx", new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" })))).value, 300);
  // A date keeps a nameless line a line of its own, and two lines alike are two lines.
  assert.equal(sumOf(csv("Date,Amount\n01/12/2026,100\n13/12/2026,200\n14/12/2026,300\n")).value, 600);
  assert.equal(sumOf(csv("Item,Amount\nRent,100\nRent,100\n")).value, 200);
});

test("a line that only happens to add up is counted and asked about; the person's yes leaves it out", () => {
  const text = "Item,Amount\nRent,100\nFood,200\nCar,300\n", found = sumOf(csv(text));
  assert.equal(found.value, 600);
  assert.deepEqual(found.maybe, [{ column: "Amount", line: "Car", value: 300, key: "Car|300" }]);
  const answered = readTables("money.csv", new TextEncoder().encode(text), { Amount: { leave: ["Car|300"] } });
  assert.equal(sumOf(answered).value, 300);
  assert.equal(sumOf(answered).maybe, undefined);
});

test("minus as a bank writes it, years as headings, and days written the other ways", () => {
  const bank = sumOf(csv('Text,Amount\nRent,"1,200.00 Dr"\nPay,"5,000.00 Cr"\nFee,500-\n'));
  assert.equal(bank.value, 3300);
  assert.ok(bank.notes.includes("Dr is counted as minus, Cr as plus") && bank.notes.includes("A number ending in - is counted as minus"));
  assert.equal(amount("Rs 500/-"), 500);
  assert.equal(sumOf(csv("Item,2025,2026\nRent,100,200\nFood,200,300\n"), "2025").value, 300);
  for (const day of ["25/12/2026 14:30", "2026/12/25", '"Dec 25, 2026"', "25th December 2026", "2026-12-25T09:00:00Z"]) {
    const [table] = csv(`Date,Amount\n${day},1\n`);
    assert.equal(table.rows[0][0].date && new Date(table.rows[0][0].date).toISOString().slice(0, 10), "2026-12-25", day);
  }
  assert.equal(csv("Note,Amount\nMarathon 5 26,1\n")[0].rows[0][0].date, undefined);
});

test("when much of a used column cannot be read, that stands at the number", () => {
  assert.deepEqual(sumOf(csv("Item,Amount\na,1\nb,abc\nc,2\n")).warn, ["1 of 3 cells of Amount could not be read"]);
  assert.equal(sumOf(csv(`Item,Amount\n${"a,1\n".repeat(19)}b,abc\n`)).warn, undefined);
  const chart = show({ type: "chart", title: "x", shape: "bars", of: { column: "Amount", how: "sum" }, along: { column: "Date", step: "month" } }, csv("Date,Amount\n13/12/2026,1\nsoon,2\n"), NOW);
  assert.deepEqual(chart.type === "chart" && chart.from.warn, ["1 of 2 cells of Date could not be read"]);
});

test("a total that stands above its lines is left out; group spaces and a leading apostrophe are read", () => {
  assert.equal(sumOf(csv("Item,Amount\nTotal,300\nRent,100\nFood,200\n")).value, 300);
  assert.equal(sumOf(csv("Item,Amount\nSubtotal,300\nRent,100\nFood,200\nSubtotal,70\nTea,30\nBus,40\n")).value, 370);
  assert.equal(sumOf(csv("Payee,Amount\nTotal,100\nShell,200\nIndian Oil,300\n")).value, 600);
  for (const space of ["\u00a0", "\u202f", "\u2009"]) assert.equal(sumOf(csv(`Item,Amount\na,"1${space}234"\nb,"2${space}000,5"\n`)).value, 3234.5);
  assert.equal(amount("12\u00a034"), null);
  assert.equal(sumOf(csv("Item,Amount\na,'100\nb,₹'200\n")).value, 300);
  assert.equal(csv("Date,Amount\n'25/12/2026,1\n")[0].rows[0][0].date !== undefined, true);
});

test("a fetched page's tables are read with their words as written, and only a shared Google Sheet's address is changed", () => {
  const tables = readTables("web.html", new TextEncoder().encode('<html><script>1</script><table><tr><th>Item</th><th>Day</th><th>Amount</th></tr><tr><td><a href="x">Rent</a></td><td>13/04/2026</td><td>1,20,000</td></tr></table></html>'));
  assert.deepEqual(tables[0].headers, ["Item", "Day", "Amount"]);
  assert.equal(tables[0].rows[0][2].value, 120000);
  assert.equal(new Date(tables[0].rows[0][1].date!).toISOString().slice(0, 10), "2026-04-13");
  assert.throws(() => readTables("web.html", new TextEncoder().encode("<html><body>Sign in</body></html>")), /No table was found/);
  const id = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms";
  assert.equal(fetchable(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`), `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`);
  for (const other of ["https://docs.google.com/spreadsheets/d/e/2PACX-1vQabcdefghijklmnop/pubhtml", "https://example.com/spreadsheets/d/x", "https://docs.google.com.evil.io/spreadsheets/d/aaaaaaaaaaaaaaaaaaaaaaaa"]) assert.equal(fetchable(other), other);
  assert.equal(webName(new Uint8Array([0x50, 0x4b, 3, 4])), "web.xlsx");
  assert.equal(webName(new TextEncoder().encode("  <!doctype html>")), "web.html");
  assert.equal(webName(new TextEncoder().encode("a,b\n1,2")), "web.csv");
});

test("a sheet that would unpack to more than 300 MB is refused from its own list, before anything is unpacked", () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Item", "Amount"], ["Rent", 100]]), "S");
  const real = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx", compression: true }));
  assert.equal(sumOf(readTables("a.xlsx", real)).value, 100);
  const ods = new Uint8Array(XLSX.write(book, { type: "array", bookType: "ods", compression: true }));
  assert.equal(sumOf(readTables("a.ods", ods)).value, 100);
  // The first entry of the list now says it unpacks to 1 GB.
  const lying = real.slice(), view = new DataView(lying.buffer);
  let at = 0;
  while (view.getUint32(at, true) !== 0x02014b50) at++;
  view.setUint32(at + 24, 1_000_000_000, true);
  assert.throws(() => readTables("a.xlsx", lying), /unpacks to too much/);
  assert.throws(() => readTables("a.csv", lying), /unpacks to too much/, "whatever it calls itself");
});

test("a board takes a renamed column or sheet only when there is one heir, and says so", () => {
  const board: Board = { v: 1, id: "a", title: "A", kind: "money", currency: "₹", source: { type: "file", projectId: "p", path: "m.csv" }, parts: [{ type: "number", title: "Total", of: { column: "Amount", how: "sum" } }], read: { Amount: { decimal: "." } } };
  const fixed = repair(board, csv("Name,Amount (INR)\na,5\n"));
  assert.deepEqual([fixed.told, fixed.board.parts[0].type === "number" && fixed.board.parts[0].of.column, fixed.board.read?.["Amount (INR)"]], [["The column Amount is now called Amount (INR): the board reads it."], "Amount (INR)", { decimal: "." }]);
  for (const text of ["Name,Amount (due)\na,5\n", "Name,Amount (INR),amount_rs\na,5,6\n", "Name,Amount (USD)\na,5\n", "Name,Sum\na,5\n", "Name,Amount\na,5\n"]) assert.deepEqual(repair(board, csv(text)).told, [], text);
  const named: Board = { ...board, parts: [{ type: "number", title: "Total", of: { sheet: "Old", column: "Amount", how: "sum" } }] };
  assert.deepEqual(repair(named, csv("Name,Amount\na,5\n")).told, ["The sheet Old is now called Sheet1: the board reads it."]);
});

test("two months are compared only when the sheet holds both of them whole", () => {
  const tables = csv("Day,Amount\n2026-10-01,100\n2026-10-31,100\n2026-11-02,150\n2026-11-30,80\n2026-12-01,10\n2026-12-20,10\n");
  const board = starter("sheet", tables, guess(tables)!, { type: "file", projectId: "p", path: "m.csv" }, "a", "A"), dated = datedBy(board)!;
  const total = board.parts.find((p) => p.type === "number" && p.of.how === "sum")!, nov = Date.UTC(2026, 10, 1), dec = Date.UTC(2026, 11, 1), oct = Date.UTC(2026, 9, 1);
  assert.deepEqual(months(tables, dated).map((m) => m.name), ["October", "November", "December"]);
  assert.equal(change(total, tables, dated, nov, NOW), "+15% compared with October");
  assert.equal(number(show(total, inMonth(tables, dated, nov), NOW)), 230);
  assert.equal(change(total, tables, dated, dec, NOW), null, "December is running");
  assert.match(notCompared(tables, dated, dec, NOW)!, /not over/);
  assert.match(notCompared(tables, dated, oct, NOW)!, /all of September/);
  // A sheet that starts in the middle of October, or ends in the middle of November, is not compared.
  for (const text of ["Day,Amount\n2026-10-12,100\n2026-11-02,150\n2026-11-30,80\n2026-12-01,1\n", "Day,Amount\n2026-10-01,100\n2026-10-31,1\n2026-11-02,150\n2026-11-20,80\n"]) assert.equal(change(total, csv(text), dated, nov, NOW), null, text);
  assert.equal(change(total, csv("Day,Amount\n2026-10-01,100\n2026-10-31,100\n2026-11-02,150\n2026-11-30,80\n,7\n2026-12-01,1\n"), dated, nov, NOW), null, "a row without a date");
});

test("came in, went out and left over are shown when the sheet says which is which, and only then", () => {
  const source = { type: "file" as const, projectId: "p", path: "bank.csv" };
  const figures = (text: string) => {
    const tables = csv(text), board = starter("money", tables, guess(tables)!, source, "a", "A");
    assert.equal(typeof checkBoard(JSON.parse(JSON.stringify(board))), "object");
    return { board, of: (title: string) => show(board.parts.find((p) => p.title === title)!, tables, NOW), titles: board.parts.map((p) => p.title) };
  };
  for (const text of [
    "Date,Payee,Category,Debit,Credit\n2026-10-01,Boss,Pay,,1000\n2026-10-05,Shop,Food,300,\n2026-11-05,Shop,Food,100,\n2026-11-07,Bus,Travel,50,\n",
    "Date,Payee,Category,Amount\n2026-10-01,Boss,Pay,1000\n2026-10-05,Shop,Food,-300\n2026-11-05,Shop,Food,-100\n2026-11-07,Bus,Travel,-50\n",
    "Date,Payee,Category,Amount\n2026-10-01,Boss,Pay,1000 Cr\n2026-10-05,Shop,Food,300 Dr\n2026-11-05,Shop,Food,100 Dr\n2026-11-07,Bus,Travel,50 Dr\n",
  ]) {
    const { of } = figures(text);
    assert.deepEqual(["Came in", "Went out", "Left over"].map((t) => number(of(t))), [1000, 450, 550], text);
    const goes = of("Where it goes"), by = of("In and out by month");
    assert.deepEqual(goes.type === "chart" && goes.points, [{ label: "Food", value: 400 }, { label: "Travel", value: 50 }], text);
    assert.deepEqual(by.type === "chart" && by.points, [{ label: "Oct 26", value: 1000, also: 300 }, { label: "Nov 26", value: 0, also: 150 }], text);
  }
  assert.ok(!figures("Date,Payee,Amount\n2026-10-01,A,100\n2026-10-02,B,200\n").titles.includes("Came in"), "one sign only");
  assert.ok(!figures("Date,Name,Amount,Status\n2026-10-01,A,100,Unpaid\n2026-10-02,B,-20,Paid\n").titles.includes("Came in"), "a list of bills");
});

test("Company watch reads by itself once after each US close, and never what was not read before", () => {
  const sat = Date.UTC(2026, 11, 26, 12), fri = Date.UTC(2026, 11, 25, 21, 30);
  assert.equal(lastClose(sat), fri);
  assert.equal(lastClose(Date.UTC(2026, 11, 28, 21, 0)), fri, "Monday before its close");
  const c = (readAt: number | null) => ({ ticker: "A", readAt, bars: [], news: [], problem: null });
  assert.deepEqual([due(c(fri - 1), sat), due(c(fri + 1), sat), due(c(null), sat)], [true, false, false]);
});
