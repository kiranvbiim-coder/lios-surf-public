import ask from "./pose-ask.webp";
import done from "./pose-done.webp";

// Both surfer pictures are read once while nothing else is to do, so that a card never stands without its own.
if (typeof Image === "function") (window.requestIdleCallback ?? setTimeout)(() => { for (const src of [ask, done]) { const picture = new Image(); picture.src = src; void picture.decode?.().catch(() => undefined); /* Only made ready early: where it is shown it is loaded again. */ } });
