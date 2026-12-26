let open = false;
const hearing = new Set<() => void>();
export const showCalendar = (next = true) => { open = next; for (const hear of hearing) hear(); };
export const calendarOpen = () => open;
export const hearCalendarView = (hear: () => void) => { hearing.add(hear); return () => { hearing.delete(hear); }; };
