/** The right mouse button on a row that has a menu opens that menu, the same one its button opens. Words that are marked, places to write in and links keep the menu of the system. */
export function watchRightClick(): () => void {
  const open = (e: MouseEvent) => {
    const at = e.target as Element;
    if (at.closest("textarea, input, a, [contenteditable]") || !document.getSelection()?.isCollapsed) return;
    const row = at.closest(".chat-row, .side-row, .k-row, .k-data-row"), button = row?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]:not(:disabled)');
    if (!button) return;
    e.preventDefault();
    if (button.getAttribute("aria-expanded") === "true") return;
    button.click();
    // The keyboard goes into it, so that the arrows and Escape work at once.
    requestAnimationFrame(() => row!.querySelector<HTMLElement>('[role="menu"] :is([role^="menuitem"], button):not(:disabled)')?.focus());
  };
  window.addEventListener("contextmenu", open);
  return () => window.removeEventListener("contextmenu", open);
}
