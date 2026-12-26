let open = false;
const hearing = new Set<() => void>();
export const showRecordings = (next = true) => { open = next; for (const hear of hearing) hear(); };
export const recordingsOpen = () => open;
export const hearRecordingsView = (hear: () => void) => { hearing.add(hear); return () => { hearing.delete(hear); }; };
