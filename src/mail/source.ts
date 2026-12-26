// What the mail and calendar screens pass around. Every word of a mail or an entry is text from outside: it is shown, never obeyed.

export interface Person { name: string; address: string }
export interface MailHead { id: string; from: Person; subject: string; /** ISO instant. */ date: string }
export interface Mail extends MailHead { to: Person[]; /** Where an answer goes, when not to the sender. */ replyTo?: Person; messageId?: string | null; references?: string[]; cc: Person[]; /** Plain text only: no picture or link in it is ever loaded (L5). */ text: string }

export interface CalendarEvent {
  id: string;
  title: string;
  /** ISO instant, or YYYY-MM-DD for an all-day event (end is the day after its last day). */
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  /** False when the event is marked free: it does not block time. */
  busy: boolean;
}

