// A test helper for code that writes documents: finds places where a new container was put on a map key that is not its alone.
import * as Y from "yjs";
import type { LiveChange } from "./changes.ts";
import { makerOf, structureOf } from "./rebuild.ts";

export interface SharedKey {
  path: string[];
  /** Changes that put a container (Y.Map, Y.Array, Y.Text, Y.Xml...) there. */
  containers: string[];
  /** Every change that set the key, containers included. */
  setBy: string[];
}

/**
 * One key can show one value, so whatever people typed in the container that loses the key is hidden. Two containers, or a
 * container and a plain value, on one key: one entry, whether one replaced the other knowingly or both came at the same moment.
 */
export function containersOnUsedKeys(changes: Iterable<LiveChange>): SharedKey[] {
  const { full, o } = structureOf(changes);
  const out: SharedKey[] = [];
  const visit = (type: Y.AbstractType<any>, path: string[]) => {
    for (let it = type._start; it; it = it.right) if (it.content instanceof Y.ContentType) visit(it.content.type, [...path, `@${it.id.client}:${it.id.clock}`]);
    for (const [key, last] of type._map) {
      const at = [...path, key];
      const setBy: string[] = [], containers: string[] = [];
      let values = 0;
      for (let it: Y.Item | null = last; it; it = it.left) {
        values += it.length;
        const by = makerOf(o.owned, it.id).id;
        setBy.push(by);
        if (it.content instanceof Y.ContentType) { containers.push(by); visit(it.content.type, at); }
      }
      if (values > 1 && containers.length) out.push({ path: at, containers: containers.sort(), setBy: setBy.sort() });
    }
  };
  for (const [name, type] of full.share) visit(type, [name]);
  return out.sort((a, b) => (a.path.join("/") < b.path.join("/") ? -1 : 1));
}
