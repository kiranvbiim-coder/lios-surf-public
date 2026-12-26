// A message that was sent before any AI is chosen: it stays in its box and goes out by itself once one is.
import { Button, Notice } from "./kit/parts";
import { wish } from "./shell/wish";

export const chooseAi = () => wish("choose-ai");

export function AiWaits() {
  return <Notice kind="warning" data-testid="ai-waits" actions={<Button main onClick={chooseAi}>Choose which AI answers</Button>}>Your message goes out as soon as an AI is chosen.</Notice>;
}
