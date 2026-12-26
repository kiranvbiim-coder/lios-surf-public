// The worker's side: takes calls one by one, so their order is the order they were made in.
import { Engine, Salvage, setAside, type EngineOptions } from "./engine.ts";
import { pack, type Answer, type Call, type Ops } from "./types.ts";

declare const self: Worker;

export function serve(opts: EngineOptions = {}): void {
  let engine: Engine | null = null;
  let salvage: Salvage | null = null;
  const open = () => { if (!engine) throw new Error("the store is not open"); return engine; };
  const ops: Ops = {
    open: (dir) => (engine = new Engine(dir, opts)).opened,
    save: (entries) => open().save(entries),
    alreadySaved: (entries) => open().alreadySaved(entries),
    page: (where, after, upTo) => open().page(where, after, upTo),
    file: (name) => open().file(name),
    close() { engine?.close(); salvage?.close(); engine = salvage = null; },
    setAside,
    salvage: (folder, after) => (salvage ??= new Salvage(folder)).page(after),
    salvageFile: (folder, name) => (salvage ??= new Salvage(folder)).file(name),
  };
  self.onmessage = ({ data }: MessageEvent<Call>) => {
    let answer: Answer;
    try {
      answer = { id: data.id, result: (ops[data.op] as (...a: unknown[]) => unknown)(...data.args) };
    } catch (e) {
      answer = { id: data.id, error: pack(e) };
    }
    self.postMessage(answer);
  };
}
