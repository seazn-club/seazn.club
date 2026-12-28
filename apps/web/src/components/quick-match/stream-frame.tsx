// The frame a quick match's video will be in, before there is one: on the camera card (`stream-card.tsx`) and on the watch page
// (`watch-page.tsx`, `watch-view.tsx`). A plain function, not a component, as home.tsx's parts are: the caller's own tree holds it.
import type { ReactNode } from "react";

/** The video as it will look, for any sport: a dark frame, the score on it, and what is being waited for. It grows with its words
 *  (`overflow-clip` is no scroll box, so the ratio is a minimum): a long translation on a 320px phone is never cut. On a tablet's wide card
 *  it is a strip, so the step under it stays in sight. `heading`: the frame is the page (the watch link), so its line is the page's own
 *  heading, set larger, and no score is drawn above it. */
export function streamFrame(sides: { home: string; away: string } | null | undefined, line: string, hint: string | null = null, { heading = false } = {}): ReactNode {
  const Line = heading ? "h1" : "p";
  return (
    <div className={`relative grid aspect-video w-full min-w-0 place-items-center overflow-clip rounded-xl bg-black/40 px-4 text-center @xl:aspect-[21/9] ${heading ? "py-6" : "pb-4 pt-16"}`}>
      {sides ? (
        <div aria-hidden="true" className="app-display absolute left-2.5 top-2.5 max-w-[62%] overflow-hidden rounded-md bg-night text-left text-[13px] font-semibold leading-tight text-cream">
          {[sides.home, sides.away].map((name, i) => (
            <div key={i} className="flex min-w-32 items-stretch justify-between gap-2.5">
              <span className="min-w-0 truncate py-1 pl-2">{name}</span>
              <span className="grid w-7 flex-none place-items-center bg-[color:var(--mk-lime)] text-night">0</span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="relative min-w-0 max-w-full">
        <Line className={`font-semibold leading-snug text-cream [overflow-wrap:anywhere] ${heading ? "text-xl sm:text-2xl" : "text-[17px]"}`}>{line}</Line>
        {hint === null ? null : <p className={`leading-snug text-[#d9d2f2] [overflow-wrap:anywhere] ${heading ? "mt-2 text-[15px] sm:text-base" : "mt-0.5 text-[13px]"}`}>{hint}</p>}
      </div>
    </div>
  );
}
