import { orElse } from "./failed";
import { useEffect, useState } from "react";
import { type ModelChoice as Model, accountCards, chooseModel, listModels, sessionView } from "./ipc";
import { Row } from "./kit/parts";
import { type Choice, Select } from "./kit/Select";
import { modelChoices, modelKey, modelOfKey } from "./modelChoices";
import { useSignIn } from "./signin";
import { ux } from "./uxText";

/** The model of this chat, on the page where one signs in: one list with a search, under who provides them. Nothing while there is none to choose. */
export function ModelChoice({ onChanged }: { onChanged: () => void }) {
  const signIn = useSignIn();
  const [choices, setChoices] = useState<Choice[]>([]), [value, setValue] = useState<string | null>(null), [problem, setProblem] = useState<string>();
  useEffect(() => {
    let stale = false;
    void Promise.all([listModels(), accountCards().catch(orElse([], "the models then stand without their provider's title")), sessionView().catch(orElse(null, "without a chat none is chosen yet"))]).then(([models, cards, view]: [Model[], Parameters<typeof modelChoices>[1], { model?: { provider: string; id: string } | null } | null]) => {
      if (stale) return;
      setChoices(modelChoices(models, cards)); setValue(view?.model?.provider ? modelKey(view.model) : null);
    }, (e) => { if (!stale) setProblem(String(e)); });
    return () => { stale = true; };
  }, [signIn.phase]);
  if (signIn.phase === "waiting" || (choices.length === 0 && !problem)) return null;
  const pick = (key: string) => { const was = value; setProblem(undefined); setValue(key); chooseModel(...modelOfKey(key)).then(onChanged, (e) => { setValue(was); setProblem(String(e)); }); };
  return <div className="model-choice"><Row title="Model (optional)" error={problem}><Select label="Model" value={value} placeholder="Choose a model" none={ux.noModelFound} choices={choices} onChange={pick} /></Row></div>;
}
