import { useEffect, useState } from "react";
import { newLook } from "./look";
import hero from "./hero.webp";

/** The start of the program: the surfer comes in on one line of water, the sign and the name under it. Once, for under three seconds; any key or press ends it,
 *  and with less movement it is not shown at all. It only covers: what is behind it is ready and keeps the keyboard. */
export function Opening() {
  const [up, setUp] = useState(() => newLook() && !["calm", "off"].includes(document.documentElement.dataset.motion ?? "") && !matchMedia("(prefers-reduced-motion: reduce)").matches && new URLSearchParams(location.search).get("opening") !== "off");
  useEffect(() => {
    if (!up) return;
    const end = () => setUp(false), id = setTimeout(end, 2900);
    for (const e of ["keydown", "pointerdown"]) window.addEventListener(e, end, true);
    return () => { clearTimeout(id); for (const e of ["keydown", "pointerdown"]) window.removeEventListener(e, end, true); };
  }, [up]);
  if (!up) return null;
  return (
    <div className="nl-opening" aria-hidden="true">
      <img className="nl-opening-surf" src={hero} alt="" />
      <svg className="nl-opening-water" viewBox="0 0 1800 140" preserveAspectRatio="none"><path d="M0 70C150 10 300 130 450 70S750 10 900 70 1200 130 1350 70 1650 10 1800 70" /></svg>
      <svg className="nl-opening-sign" viewBox="4 2 92 96"><path pathLength="1" className="nl-top" d="M82 25C73 11 55 6 39 11C22 17 13 33 19 47C25 60 41 62 55 57C43 56 35 49 36 40C38 27 57 20 82 25Z" /><path pathLength="1" d="M82 25C73 11 55 6 39 11C22 17 13 33 19 47C25 60 41 62 55 57C43 56 35 49 36 40C38 27 57 20 82 25Z" className="nl-foot" transform="rotate(180 50 50)" /></svg>
      <b>{[..."LiOS-Surf"].map((c, i) => <span key={i}>{c}</span>)}</b>
      <small>by Limuria Intelligence</small>
    </div>
  );
}
