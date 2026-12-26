import { orElse } from "./failed";
/** Chats that are being opened this moment, by their id: a second engine for one of them would be refused, or would overtake the first. */
export type Opening = Map<string, { back: boolean; done: Promise<number | null> }>;

/** Starts chat `id`, or takes the start of it that is under way beside. Only such a one is taken: it goes on whatever is pressed meanwhile, while a start
 *  on the screen is overtaken by the next. Asked for the screen, the person is told (`say`) and the chat comes to the front when it is there, unless
 *  another has come there meanwhile (`front`); `take` says whether it could be brought. */
export async function openOnce(opening: Opening, id: string, back: boolean, { start, say, front, take }: {
  start: () => Promise<number | null>; say: () => void; front: () => number; take: (key: number) => boolean;
}): Promise<number | null> {
  const under = opening.get(id);
  if (under?.back) {
    if (back) return under.done;
    const was = front();
    say();
    const key = await under.done.catch(orElse(null, "its own start says why; this one is tried next"));
    if (front() !== was) return null;
    if (key !== null && take(key)) return key;
  }
  const mine = { back, done: start() };
  opening.set(id, mine);
  try { return await mine.done; } finally { if (opening.get(id) === mine) opening.delete(id); }
}
