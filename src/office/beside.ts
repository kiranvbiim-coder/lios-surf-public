/** The chat, with its questions, beside an open sheet, document or presentation: the app's frame draws in to a column on the right and the Office screen leaves it free. */
import "./beside.css";

/** Call while the chat is to stand beside; give the screen the class `beside` and do not cover the page (`coversPage`) meanwhile. Answers how to end it. */
export function chatBeside(): () => void {
  document.documentElement.dataset.officeBeside = "";
  return () => { delete document.documentElement.dataset.officeBeside; };
}
