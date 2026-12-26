// A choice made in the Menu or in Search goes to what was chosen: whatever page lies over the window is left first. An editor asks about unsaved work itself.
import { closeBoards } from "../board/view";
import { showCalendar } from "../calendar/view";
import { showMyDay } from "../day/store";
import { showMail } from "../mail/store";
import { showJobs } from "../jobs/view";
import { leaveOffice } from "../office/open";
import { showRecordings } from "../recordings/view";
import { showSea } from "../sea/view";
import { closeTeam } from "../teampart/TeamSwitch";

export function leavePages(): void {
  closeBoards(); showCalendar(false); showMail(false); showMyDay(false); showRecordings(false); showSea(false); showJobs(null); closeTeam(); leaveOffice();
}
