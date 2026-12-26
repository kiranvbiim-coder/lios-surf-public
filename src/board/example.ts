// A board before any data is connected: a made-up bank statement, said to be so. It shows what a board can do: came in, went out, left over, and the months.
import { guess, starter } from "./make";
import { readTables } from "./read";

const MONTH = (month: string, last: number, pay: number, food: number, travel: number) => [
  `2026-${month}-01,Salary,Salary,${pay},${pay + 100000}`, `2026-${month}-03,Landlord,Rent,-22000,${pay + 78000}`,
  `2026-${month}-09,Green Basket,Food,-${food},${pay + 78000 - food}`, `2026-${month}-${last},Metro,Travel,-${travel},${pay + 78000 - food - travel}`,
].join("\n");
const MADE_UP = ["Date,Payee,Category,Amount,Balance", MONTH("09", 30, 90000, 9000, 3000), MONTH("10", 31, 90000, 11000, 2500), MONTH("11", 30, 95000, 12500, 4100), MONTH("12", 18, 95000, 6000, 1500), ""].join("\n");
export function example() {
  const tables = readTables("example.csv", new TextEncoder().encode(MADE_UP));
  return { tables, board: starter("money", tables, guess(tables)!, { type: "file", projectId: "example", path: "example.csv" }, "example", "My money (example)") };
}
