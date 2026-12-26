/** Examples for the first start, by profession: two sentences a person would really type, which work with the person's own files in the folder. They go into the message
 *  box like the ones of start/examples.ts; the person sends them. No medical, legal or tax advice. */
export interface Profession { id: string; name: string; tries: readonly [string, string]; /** Works with papers of other people: the sentence CAREFUL (pages.ts) stands beside its examples. */ careful?: true }

export const professions: readonly Profession[] = [
  { id: "teacher", name: "Teacher or trainer", tries: ["Turn the chapter in this folder into a lesson plan for 45 minutes, with a short task at the end", "Make a timetable for classes 6 to 8 from this list of teachers and subjects, with no teacher in two rooms at once"] },
  { id: "accountant", careful: true, name: "Accountant or bookkeeper", tries: ["Compare the bank list with the invoice list in this folder and show me what does not match", "Put all GST invoices in this folder into one sheet with date, company, GSTIN, amount and GST"] },
  { id: "finance", name: "Finance analyst", tries: ["Explain in half a page why this month's costs differ from the budget sheet", "Build a sheet with three cases for next year's sales, and let me change the growth myself"] },
  { id: "shop", name: "Shop, restaurant or hotel owner", tries: ["Show me from the sales file which products sell best on which day of the week", "Make a staff plan for next week from the list of who can work when"] },
  { id: "sales", name: "Sales", tries: ["Sort my customer list by who I have not written to for longest, and draft a short mail for the first five", "Write a two-page offer for this customer from my notes and our price list"] },
  { id: "marketing", name: "Marketing", tries: ["Turn this product sheet into five short posts, each with a different idea", "Compare the results of our last campaigns in this file and say what worked best"] },
  { id: "support", name: "Customer service", tries: ["Group the complaints in this file by subject and count them", "Write a friendly answer to this complaint, using only what our return rules say"] },
  { id: "hr", careful: true, name: "Human resources", tries: ["Write a job advert from these notes, in plain and friendly words", "Make a first-week plan for a new colleague from our welcome papers"] },
  { id: "office", name: "Office and assistance", tries: ["Turn my meeting notes into a page with decisions, tasks, names and dates", "Make an agenda for Thursday from the open points in these files"] },
  { id: "consultant", name: "Consultant", tries: ["Read the interview notes in this folder and list the five points that come up most, each with a quote", "Make a presentation with eight slides from this report, one message on each slide"] },
  { id: "operations", name: "Operations and logistics", tries: ["Find in this delivery list which suppliers were late most often, and by how many days", "Make a sheet that shows which parts are below their lowest stock"] },
  { id: "engineer", name: "Engineering and production", tries: ["Collect the measured values from these test reports in one table and mark those outside the limits", "Write step-by-step instructions for this machine from my notes, for a new colleague"] },
  { id: "software", name: "Software and data", tries: ["Explain what the program in this folder does and where I should start reading", "Clean this table: find double rows, empty fields and dates that cannot be right"] },
  { id: "researcher", name: "Researcher", tries: ["Read the papers in this folder and make a table with question, method, result and limits", "Show me where these three texts disagree, with the sentence from each"] },
  { id: "journalist", name: "Writer or journalist", tries: ["Shorten this article to 400 words and keep all quotes as they are", "List every fact in this draft that I should check before it is printed"] },
  { id: "legal", careful: true, name: "Law office", tries: ["List all dates, names and amounts in this contract, each with its paragraph", "Compare these two versions of the contract and show every change in a table"] },
  { id: "tax", careful: true, name: "Tax office", tries: ["Make a list for each client of the papers that are still missing, from this overview", "Draft a polite letter asking the client for the missing papers on this list"] },
  { id: "health", careful: true, name: "Clinic or practice", tries: ["Rewrite this notice for our waiting room in short and simple words", "Make a duty plan for next month from these wishes and show me the gaps"] },
  { id: "property", name: "Property and construction", tries: ["Make one sheet from these rental papers with tenant, rent, start and end date", "Write a description of this flat from my notes, honest and without big words"] },
  { id: "energy", name: "Energy and farming", tries: ["Make a table and a short summary of our energy use by month from these bills", "Compare the harvest of the last years in this file, field by field"] },
  { id: "nonprofit", name: "Charity or association", tries: ["Write a one-page report for our donors from these project notes and figures", "Make a budget for our summer event with income, costs and what is left"] },
  { id: "public", name: "Public office and policy", tries: ["Summarise this long report on one page, with the chapter for each point", "Sort the answers to our survey by subject and show arguments for and against"] },
];
