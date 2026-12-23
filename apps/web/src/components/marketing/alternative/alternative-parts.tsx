import type { AlternativeShot } from "@/lib/alternatives";
import "./alternative.css";

/**
 * The parts of an "alternative to <tool>" page (/<lang>/alternative/<tool>): who each product fits, the comparison table, our screens, the
 * situations a typed score does not cover, and where the other product is stronger. They sit inside the product pages' `.mkp` main and the
 * pilot pages' bands. All server components, and all copy arrives already translated.
 */

/** Our side and theirs, always in this order, each with the same colour marker wherever it is named. */
export interface AlternativeNames {
  us: string;
  them: string;
}

export function AlternativeFits({ us, them }: { us: { title: string; items: string[] }; them: { title: string; items: string[] } }) {
  return (
    <div className="alt-fits" data-testid="alternative-fits">
      {[{ side: "alt-us", ...us }, { side: "alt-them", ...them }].map((c) => (
        <div key={c.side} className="alt-fit">
          <h3 className={`mkp-d alt-who ${c.side}`}>{c.title}</h3>
          <ul>
            {c.items.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * One row per point. From 768px it is a table with a header row that stays in view; below that each row is a card that names both sides
 * itself. The roles are spelled out because a table laid out as blocks loses its meaning to a screen reader in some browsers.
 */
export function AlternativeTable({
  caption,
  need,
  names,
  rows,
}: {
  caption: string;
  need: string;
  names: AlternativeNames;
  rows: { id: string; label: string; us: string; them: string }[];
}) {
  return (
    <table className="alt-table" role="table" data-testid="alternative-table">
      <caption className="sr-only">{caption}</caption>
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">
            {need}
          </th>
          <th scope="col" role="columnheader">
            <span className="alt-who alt-us">{names.us}</span>
          </th>
          <th scope="col" role="columnheader">
            <span className="alt-who alt-them">{names.them}</span>
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rows.map((r) => (
          <tr key={r.id} role="row" data-testid="alternative-row">
            <th scope="row" role="rowheader">
              {r.label}
            </th>
            <td role="cell">
              <span className="alt-who alt-us alt-cell-who">{names.us}</span>
              {r.us}
            </td>
            <td role="cell">
              <span className="alt-who alt-them alt-cell-who">{names.them}</span>
              {r.them}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One sport on a phone: two screens of the same match, and what the app keeps for the scorer. */
export function AlternativeScreen({
  id,
  title,
  points,
  shots,
}: {
  id: string;
  title: string;
  points: string[];
  shots: (AlternativeShot & { alt: string; caption: string })[];
}) {
  return (
    <article className="alt-screen" data-testid={`alternative-screen-${id}`}>
      <div className="alt-shots">
        {shots.map((s) => (
          <figure key={s.id}>
            {/* eslint-disable-next-line @next/next/no-img-element -- fixed, pre-sized captures, as in product/parts.tsx */}
            <img src={s.src} width={s.width} height={s.height} alt={s.alt} loading="lazy" decoding="async" />
            <figcaption>{s.caption}</figcaption>
          </figure>
        ))}
      </div>
      <div>
        <h3 className="mkp-d">{title}</h3>
        <ul>
          {points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
    </article>
  );
}

/** Titled notes side by side. `night` is the panel under the screens, `plain` the list of what the other product does better. */
export function AlternativeNotes({ tone, items }: { tone: "night" | "plain"; items: { id: string; title: string; body: string }[] }) {
  return (
    <dl className={`alt-notes alt-notes-${tone}`}>
      {items.map((it) => (
        <div key={it.id}>
          <dt className="mkp-d">{it.title}</dt>
          <dd>{it.body}</dd>
        </div>
      ))}
    </dl>
  );
}
