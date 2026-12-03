// Step 8b (per-sport overlay T2; I-2, R28 as amended by R63, owner 2026-11-30): Reconnecting says which feed dropped.
// The phone and a browser host keep their video and lose the SCORE, so they say the score line; the compositor loses
// the camera or the stream, so it says the stream line. Driven through the real seam: `buildFrame` (which asks
// `reconnectingFeedFor(host)`) into each sport's design, rendered, on a Reconnecting card, in every locale. The strings
// come from the dictionaries; the English pins come from the ruling's words, not from the code.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import en from "@/dictionaries/en/public.json";
import es from "@/dictionaries/es/public.json";
import fr from "@/dictionaries/fr/public.json";
import nl from "@/dictionaries/nl/public.json";
import { t } from "@/lib/i18n-runtime";
import type { OverlayMsg } from "@/lib/overlay-model";
import { DESIGN_BY_SPORT } from "../../designs";
import type { SportKey } from "../../designs/types";
import { BASE_MODEL } from "../../designs/__tests__/_frame";
import type { OverlayHost } from "../../live/overlay-live-transport";
import { buildFrame, type FrameInputs } from "../build-frame";
import { MATCH_TAG_ON_LOAD_MS } from "../match-tag";
import { SPORTS as CLOCK_GOAL_SPORTS } from "../../designs/clock-goal/__tests__/_break-frames";
import { SET_SPORTS } from "../../designs/set/__tests__/_set-frames";

/** Groups 1-2 G6: the clock-and-goal and set designs draw a Reconnecting card for the COMPOSITOR only (it lost the camera). On the phone and a browser
 *  source the video is live and only the score is stale, which the CORE marks itself (G10's `ovl-stale`, outside the cards), so these designs have no
 *  score-feed card to name a line on: their phone / browser rows are G10's, counted here as `owed`, never silently dropped. */
const NO_SCORE_FEED_CARD: ReadonlySet<string> = new Set<string>([...CLOCK_GOAL_SPORTS, ...SET_SPORTS]);

const LOCALES = { en, es, fr, nl } as Record<string, Record<string, string>>;
const SCORE_KEY = "overlay.scene.reconnecting.scoreLine";
const STREAM_KEY = "overlay.scene.reconnecting.line";
/** R63's words (owner 2026-11-30), typed from the ruling. */
const R63 = { scoreLine: "Live score reconnecting…", line: "Live stream reconnecting…" };
/** Phone rows lead (R53). Which line each host owes, from the ruling: the compositor lost the camera/stream. */
const HOSTS: readonly [OverlayHost, "score" | "stream"][] = [
  ["phone", "score"],
  ["browser", "score"],
  ["compositor", "stream"],
];

function reconnectingCard(sportKey: SportKey, host: OverlayHost, dict: Record<string, string>): string {
  const msg: OverlayMsg = (key, vars) => t(dict, key, vars);
  const inputs: FrameInputs = {
    sportKey,
    host,
    live: { status: "in_play", summary: null, outcome: null, lastSeq: 1, venueTz: "UTC" },
    model: BASE_MODEL,
    tick: [false, false],
    decision: { scene: "reconnecting", card: "reconnecting" },
    showMatchCard: true,
    moment: null,
    phase: "hold",
    faces: { plan: null, cricket: null },
    slateMeta: null,
    // Past the match tag's on-load showing: this card is drawn on its own.
    sinceMountMs: MATCH_TAG_ON_LOAD_MS,
    matchElapsed: null,
    clock: { label: null, reading: null },
    reducedMotion: false,
    msg,
  };
  const design = DESIGN_BY_SPORT[sportKey];
  return renderToStaticMarkup(design.Component({ frame: buildFrame(inputs) }) as ReactElement);
}

const owed_ = (sportKey: SportKey, host: OverlayHost): boolean => NO_SCORE_FEED_CARD.has(sportKey) && host !== "compositor";

describe("Reconnecting names the feed that dropped, per host (R28/R63)", () => {
  it("phone and browser draw the score line, the compositor the stream line — every sport's design, every locale", () => {
    let checked = 0;
    let carved = 0;
    const hostsSeen = new Set<OverlayHost>();
    for (const sportKey of Object.keys(DESIGN_BY_SPORT) as SportKey[]) {
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const score = dict[SCORE_KEY];
        const stream = dict[STREAM_KEY];
        expect(score, `${locale} has ${SCORE_KEY}`).toBeTruthy();
        expect(stream, `${locale} has ${STREAM_KEY}`).toBeTruthy();
        expect(score, `${locale}: the two lines differ, or a row cannot tell them apart`).not.toBe(stream);
        for (const [host, owed] of HOSTS) {
          if (owed_(sportKey, host)) {
            carved++;
            hostsSeen.add(host);
            continue;
          }
          const html = reconnectingCard(sportKey, host, dict);
          // The legacy bug's match card names its card `data-card`; cricket's own scene card (T6b's switch) `data-scene-card`.
          expect(html, `${sportKey}/${locale}/${host}: a Reconnecting card is drawn`).toMatch(/data-(?:scene-)?card="reconnecting"/);
          const [want, not] = owed === "score" ? [score!, stream!] : [stream!, score!];
          expect(html, `${sportKey}/${locale}/${host}: its line`).toContain(want);
          expect(html, `${sportKey}/${locale}/${host}: never the other host's line`).not.toContain(not);
          hostsSeen.add(host);
          checked++;
        }
      }
    }
    expect(hostsSeen.size, "per host, counted 3").toBe(3);
    expect(checked + carved, "sports × locales × hosts").toBe(Object.keys(DESIGN_BY_SPORT).length * 4 * 3);
    // Per sport, the compositor row is ALWAYS drawn (its card is these designs' own), so no sport is wholly owed.
    expect(carved, "anti-vacuity: the carve-out is exactly the group 1-2 sports on the two score-feed hosts").toBe(NO_SCORE_FEED_CARD.size * 4 * 2);
    expect(checked).toBeGreaterThan(0);
  });

  it("the English lines are R63's words", () => {
    expect(en[SCORE_KEY as keyof typeof en]).toBe(R63.scoreLine);
    expect(en[STREAM_KEY as keyof typeof en]).toBe(R63.line);
  });
});
