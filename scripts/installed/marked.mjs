// Every message a run types says that it is a test, so a person who looks at the Mac knows to leave it alone. The mark is taken out again
// of what the steps read, so no step has to know about it.
export const MARK = " (TEST RUN)";
/** Not marked: slash and shell commands (the mark would become part of the command) and the single letters that only try the box. */
const isMessage = (v) => v.trim().length > 12 && !/^[/!$]/.test(v.trim());

/** The connection of ax.mjs with marked messages. */
export function marked(a) {
  return { ...a, type: (field, value, mode) => a.type(field, field === "Message" && isMessage(value) ? value + MARK : value, mode), text: () => a.text().split(MARK).join("") };
}
