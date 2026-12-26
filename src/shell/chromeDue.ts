/** F22: whether Chrome is still offered on Home. */
const KEY = "lios-chrome-offer";
/** `due`: whoever is new and has not answered. Someone who had the program before is never asked here. */
export function chromeDue(isNew: boolean, store: Pick<Storage, "getItem" | "setItem"> = localStorage): boolean {
  if (isNew && store.getItem(KEY) === null) store.setItem(KEY, "due");
  return store.getItem(KEY) === "due";
}

export const answerChrome = (as: string): void => localStorage.setItem(KEY, as);
