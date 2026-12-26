// Ours, not copied (see scripts/vendor-tool-view.mjs): the engine's views draw prose with this app's Markdown (safe links, no fetched pictures).
import { openLink } from "../../../../../../ipc";
import { Markdown as Own } from "../../../../../../Markdown";

export const Markdown = ({ text }: { text: string }) => <Own text={text} onLink={(url) => void openLink(url).catch(() => {})} />;
