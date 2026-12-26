/** The LiOS mark as LiOS Company draws it (components/brand/LiosMark.tsx, own code): a bold "LiOS" with a small sun dot raised
 *  after it. Surf adds a lighter "Surf"; the sun follows the accent. `large` is the empty-state version: just the sun with a halo. */
export function Mark({ size = "regular" }: { size?: "regular" | "sun" }) {
  if (size === "sun") return <span className="mark-sun" role="img" aria-label="LiOS-Surf"><span /></span>;
  return <span className="mark" role="img" aria-label="LiOS-Surf"><span className="mark-word" aria-hidden="true">LiOS<span className="mark-dot" data-dot="mark" /></span><span className="mark-surf" aria-hidden="true">Surf</span></span>;
}
