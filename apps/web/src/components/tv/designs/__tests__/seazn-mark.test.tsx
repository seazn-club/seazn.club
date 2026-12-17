// Owner 2026-12-07 ("have a similar logo from overlay"): where a TV screen drew the product's name as a word, it draws the stream
// overlay's Seazn Sports logo: the night file, at the overlay's own watermark opacity, its text alternative the screen's brand word.
// Happy path: both boards (generic and badminton), every screen a board can show. The wall's header is `core/__tests__/wall.test.tsx`.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LOGO_WATERMARK_OPACITY } from "@/components/overlay/core/watermark";
import { designFor } from "..";
import { TV_STATES } from "../types";
import { countOf, frameOf } from "./_frame";

const LOGO = "/brand/seazn-logo-night-tight.png";

describe("the TV screens' Seazn mark", () => {
  it("every board screen draws the overlay's logo once, at the overlay's opacity, named by the screen's brand word", () => {
    expect(existsSync(join(fileURLToPath(new URL(".", import.meta.url)), "../../../../../public", LOGO)), "the file is served").toBe(true);
    let checked = 0;
    for (const sportKey of ["generic", "badminton"]) {
      for (const state of TV_STATES) {
        const frame = frameOf({ sportKey, state, ...(state === "live" ? {} : { match: null }) });
        const markup = renderToStaticMarkup(createElement(designFor(sportKey).Board, { frame }));
        const where = `${sportKey} / ${state}`;
        expect(countOf(markup, "tv-mark"), where).toBe(1);
        const mark = /<img[^>]*data-testid="tv-mark"[^>]*>/.exec(markup)?.[0] ?? "";
        expect(mark, `${where}: an image`).toContain(`src="${LOGO}"`);
        expect(mark, where).toContain(`alt="⟦brand⟧"`);
        expect(mark, where).toContain(`opacity:${LOGO_WATERMARK_OPACITY}`);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: two designs by every screen").toBe(2 * TV_STATES.length);
  });
});
