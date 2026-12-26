import type { Extras, Slide } from "./model";
import { lines } from "./model";

/** One slide drawn as words on a 16:9 page: the look of the file itself is not drawn. Speaker notes never stand on it. */
export function SlideView({ slide, extras }: { slide: Slide; extras: Extras }) {
  return (
    <article className={`slide ${slide.layout}`} aria-label={slide.title || "Untitled slide"}>
      {slide.title && <h3>{slide.title}</h3>}
      {slide.subtitle && <p className="slide-sub">{slide.subtitle}</p>}
      {lines(slide.bullets).length > 0 && <ul>{lines(slide.bullets).map((line, i) => <li key={i}>{line}</li>)}</ul>}
      {extras.tables.map((table, t) => <table key={t}><tbody>{table.map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c}>{cell}</td>)}</tr>)}</tbody></table>)}
      {extras.pictures.length > 0 && <div className="slide-pictures">{extras.pictures.map((src, i) => <img key={i} src={src} alt="" />)}</div>}
      {extras.others.map((words, i) => <p key={i} className="slide-kept">{words} is in the file and is not shown here.</p>)}
    </article>
  );
}
