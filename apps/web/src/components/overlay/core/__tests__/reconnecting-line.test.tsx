// Step 8b (per-sport overlay T2; I-2, R28 as amended by R63, owner 2026-11-30) as it stands after G10 F2 (owner 2026-12-03): a Reconnecting
// CARD is the compositor's alone — it lost the camera or the stream, and the card says so. A phone or a browser source keeps its video and loses
// the SCORE, so it draws no card: the design keeps the last panel and the core adds the stale marker (`stale-marker.test.tsx`, which owns that
// words' four locales). Driven through the real seam: `buildFrame` into each sport's design, rendered on a Reconnecting card, in every locale.
// The strings come from the dictionaries; the English pin comes from the ruling's words, not from the code.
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
import { buildFrame, type FrameInputs } from "../build-frame";
import { MATCH_TAG_ON_LOAD_MS } from "../match-tag";

const LOCALES = { en, es, fr, nl } as Record<string, Record<string, string>>;
const STREAM_KEY = "overlay.scene.reconnecting.line";
/** R63's words (owner 2026-11-30), typed from the ruling: the compositor lost the camera or the stream. */
const R63_STREAM_LINE = "Live stream reconnecting…";

function reconnectingCard(sportKey: SportKey, dict: Record<string, string>): string {
  const msg: OverlayMsg = (key, vars) => t(dict, key, vars);
  const inputs: FrameInputs = {
    sportKey,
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

describe("the Reconnecting card names the stream that dropped (R28/R63, the compositor's card)", () => {
  it("every sport's design draws it with the stream line, in every locale", () => {
    let checked = 0;
    for (const sportKey of Object.keys(DESIGN_BY_SPORT) as SportKey[]) {
      for (const [locale, dict] of Object.entries(LOCALES)) {
        const stream = dict[STREAM_KEY];
        expect(stream, `${locale} has ${STREAM_KEY}`).toBeTruthy();
        const html = reconnectingCard(sportKey, dict);
        // Every design's scene card names its kind in `data-scene-card` (cricket's own, the shared clock-and-goal / set card, the other design's).
        expect(html, `${sportKey}/${locale}: a Reconnecting card is drawn`).toMatch(/data-scene-card="reconnecting"/);
        expect(html, `${sportKey}/${locale}: its line`).toContain(stream!);
        checked++;
      }
    }
    expect(checked, "sports × locales").toBe(Object.keys(DESIGN_BY_SPORT).length * 4);
    expect(checked).toBeGreaterThan(0);
  });

  it("the English line is R63's words", () => {
    expect(en[STREAM_KEY as keyof typeof en]).toBe(R63_STREAM_LINE);
  });
});
