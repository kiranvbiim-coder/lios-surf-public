import { useBarPage } from "../newlook/barPage";
import { type ComponentType, lazy, Suspense, useEffect, useState } from "react";
import { State } from "../kit/parts";
import { OFFICE_CLOSED, OFFICE_EVENT, type Wanted } from "./open";

/**
 * Each editor and its packages are a part of their own that is fetched when it is first opened, so the app starts as fast as without them. A kind of screen is a folder here
 * with one file `…Screen.tsx` whose default export takes these two.
 */
export interface OfficeScreen { from: Wanted["from"]; draft?: string; file?: Wanted["file"]; onClose: () => void; /** Another screen was asked for: close as the Close button does, or call `onStay`. */ asked?: boolean; onStay?: () => void }
/** The kinds whose screens do that; while another kind is open a request is not taken. */
const CAN_BE_ASKED = ["sheet", "doc", "slides", "finance"];
const SCREENS = Object.fromEntries(Object.entries(import.meta.glob<{ default: ComponentType<OfficeScreen> }>(["./*/*Screen.tsx", "../finance/*Screen.tsx"])).map(([path, load]) => [path.split("/")[1]!, lazy(load)]));

const PAGES: Record<string, string> = { sheet: "Sheet", doc: "Document", slides: "Presentation", finance: "Company watch" };

export function Office() {
  /** The screen that is open, and one asked for while it was. `nr`: each request is a screen of its own. */
  const [state, setState] = useState<{ wanted: Wanted | null; next: Wanted | null; nr: number }>({ wanted: null, next: null, nr: 0 });
  const { wanted, next, nr } = state;
  useEffect(() => {
    const hear = (event: Event) => {
      const asked = (event as CustomEvent<Wanted>).detail;
      setState((was) => (!was.wanted && asked.kind === "leave" ? was : !was.wanted ? { wanted: asked, next: null, nr: was.nr + 1 } : CAN_BE_ASKED.includes(was.wanted.kind) ? { ...was, next: asked } : was));
    };
    window.addEventListener(OFFICE_EVENT, hear);
    return () => window.removeEventListener(OFFICE_EVENT, hear);
  }, []);
  const Screen = wanted && SCREENS[wanted.kind];
  useBarPage(wanted && Screen ? PAGES[wanted.kind] ?? "Office" : null);
  return Screen ? <Suspense fallback={<div className="office"><State kind="loading" title="Opening…" /></div>}><Screen key={nr} from={wanted.from} draft={wanted.draft} file={wanted.file} asked={next !== null} onStay={() => setState((was) => ({ ...was, next: null }))} onClose={() => { setState((was) => ({ wanted: was.next?.kind === "leave" ? null : was.next, next: null, nr: was.nr + 1 })); window.dispatchEvent(new Event(OFFICE_CLOSED)); }} /></Suspense> : null;
}
