/** The made-up files of the four big example jobs (F67). Every file says that it is made up. */
export interface SampleFile { name: string; content: string }

const MADE = "Made-up example for trying LiOS-Surf. No real person, company or figure.";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const csv = (rows: (string | number)[][]) => rows.map((r) => r.join(",")).join("\n") + "\n";

const reports: SampleFile[] = MONTHS.map((month, i) => ({
  name: `${String(i + 1).padStart(2, "0")}-${month.toLowerCase()}.csv`,
  content: csv([
    ["Branch", "Sales", "Costs", "Orders", "Note"],
    ["North", 182000 + i * 4100, 121000 + i * 2300, 410 + i * 7, "made up"],
    // One figure is missing on purpose: the job says what it could not find.
    ["South", i === 6 ? "" : 164000 + (i % 4) * 6200, 118000 + i * 1900, 372 + (i % 5) * 11, "made up"],
    ["West", 96000 + i * 2800, 71000 + (i % 3) * 3400, 205 + i * 4, "made up"],
  ]),
}));

const business: SampleFile[] = [{ name: "my-idea.md", content: `# A new business (${MADE})

I want to start a lunch box service for offices: home-style vegetarian meals, delivered by 12.30.

- Town: Pune, the area around Baner
- Money to start: about 3,00,000 rupees
- Who cooks: me and one helper
- To find out: who already does this nearby, what they charge, what I should charge
` }];

const papers: SampleFile[] = [{ name: "my-topic.md", content: `# My topic (${MADE})

Does keeping a phone away while studying improve what students remember a week later?

- Level: bachelor's thesis
- Wanted: an outline with real sources under each part

Check every found paper yourself before you cite it: an AI can get titles, authors and years wrong.
` }];

const bills: SampleFile[] = [
  { name: "bills.csv", content: csv([["Bill", "Customer", "Date", "Due", "Amount", "Note"],
    ["B-101", "Paper Lantern Traders", "2026-09-02", "2026-09-17", 18500, "made up"], ["B-102", "Blue Kite Stores", "2026-09-09", "2026-09-24", 7200, "made up"],
    ["B-103", "Orange Tree and Sons", "2026-10-01", "2026-10-16", 24000, "made up"], ["B-104", "Paper Lantern Traders", "2026-10-12", "2026-10-27", 9900, "made up"],
    ["B-105", "Green Leaf Cafe", "2026-11-03", "2026-11-18", 13400, "made up"]]) },
  { name: "bank-statement.csv", content: csv([["Date", "From", "Reference", "Received", "Note"],
    ["2026-09-15", "PAPER LANTERN", "B-101", 18500, "made up"], ["2026-10-02", "BLUE KITE", "part of B-102", 5000, "made up"],
    ["2026-10-20", "ORANGE TREE", "B-103", 24000, "made up"], ["2026-11-25", "GREEN LEAF", "", 13400, "made up"]]) },
];

export const SAMPLES = { reports, business, papers, bills };
