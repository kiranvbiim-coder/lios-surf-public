import "./pages.css";
import type { ReactNode } from "react";
import { stands } from "./motion";

// What several pages share and the kit does not have: the words at the left, one large number, the word cut off by the edge.

/** One of the words at the left of a page. */
export function Word({ children, count, on, onClick, className = "" }: { children: string; count?: number; on: boolean; onClick: () => void; className?: string }) {
  return <button type="button" className={`p-word ${className}${on ? " on" : ""}`} aria-current={on || undefined} onClick={onClick}><span>{children}</span>{count !== undefined && <span className="count">{count}</span>}</button>;
}

/** The one number a page is about, and what it counts. */
export const Big = ({ children, says }: { children: string; says: ReactNode }) => <p className="p-big" data-added=""><strong>{children}</strong><span>{says}</span></p>;

/** A name so large that the lower edge cuts it. It is a picture of the name: the name itself stands in the text. */
export const CutWord = ({ children }: { children: string }) => <p className="p-cut" aria-hidden="true" data-added=""><span>{children}</span></p>;

/** A question in its own place in a page: what will happen, and the answers. */
export function Asks({ title, label, children, answers, role = "alertdialog", ...rest }: { title?: string; label?: string; children?: ReactNode; answers: ReactNode; role?: "alertdialog" | "alert" | "group" | "status"; "data-testid"?: string }) {
  return <div {...rest} className="p-asks" role={role} aria-label={label}>{title && <strong>{title}</strong>}{children}<div className="k-actions">{answers}</div></div>;
}

/** The state of a thing in a word or two, with a dot; the word says it, the dot only helps to find it. */
export const Status = ({ tone, children, ...rest }: { tone: "ok" | "bad" | "off" | "warn"; children: ReactNode; "data-testid"?: string }) => <span {...rest} className={`p-status ${tone}`}><i aria-hidden="true" />{children}</span>;

/** Brings an element to the top of what scrolls it. Only that moves: `scrollIntoView` would push the page itself out of its frame. */
export function bring(el: Element | null | undefined): void {
  let box = el?.parentElement ?? null;
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  if (el && box) box.scrollTo({ top: box.scrollTop + el.getBoundingClientRect().top - box.getBoundingClientRect().top - 16, behavior: stands() ? "auto" : "smooth" });
}

/** Brings an element of the page into sight and gives it the keyboard. */
export function goTo(el: Element | null | undefined): void {
  if (!(el instanceof HTMLElement)) return;
  bring(el);
  const first = el.matches("button, input") ? el : el.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled)");
  first?.focus({ preventScroll: true });
}
