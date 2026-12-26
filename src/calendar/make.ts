// Making an entry: an .ics file saved where the person chooses, which they open in their own calendar. LiOS writes to no calendar.
import { placeFile, writeFile } from "../office/host";
import { icsOf, type Wished } from "./entries";

/** False: the person chose no place. */
export async function saveEntry(wished: Wished): Promise<boolean> {
  const file = await placeFile(`${wished.title.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || "Entry"}.ics`, ["ics"]);
  if (!file) return false;
  await writeFile(file.id, new TextEncoder().encode(icsOf(wished, `${crypto.randomUUID()}@lios-surf`, Date.now())));
  return true;
}
