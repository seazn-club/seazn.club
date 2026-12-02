// W6 double elimination, app PR B, Task 11 fix round 1 (I1): the poster's draw model for an "if needed" grand-final reset (`isIfNeededReset`): its row carries the marker, `home` holds the
// owner's word in the org's locale, `away` is empty - never the two slot labels of a match that may not be played. The route prints that row as the word alone (the PDF-level proof is
// in app/(public)/live/.../poster.pdf/__tests__/route.test.ts). Every other row of the same stage is untouched.
// Sport-free by construction (M6): the form is told by stored columns (ext_key, status, outcome, the two seats); `buildDrawModel` takes no sport, so one input shape is the whole space.
// Words come from the real dictionaries (en, es, fr, nl) through the same `msgFor` resolver the route hands the builder.
import { describe, expect, it } from "vitest";
import { msgFor } from "@/lib/messages-i18n";
import type { Locale } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import type { SlotLabelLookup } from "@/lib/slot-label";
import type { PublicFixture } from "@/server/public-site/data";
import { buildDrawModel } from "@/lib/poster-draw";
import ui from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

const lookupFor = (locale: Locale): SlotLabelLookup => (k: MessageKey, v?: Record<string, string | number>) => msgFor(locale, k, v);
const WORDS: Record<Locale, string> = { en: ui["fixture.status.ifNeeded"], es: uiEs["fixture.status.ifNeeded"], fr: uiFr["fixture.status.ifNeeded"], nl: uiNl["fixture.status.ifNeeded"] } as never;

const F = (over: Partial<PublicFixture>): PublicFixture =>
  ({
    id: "f", division_id: "d1", stage_id: "s1", pool_id: null, round_no: 1, seq_in_round: 1, home_entrant_id: null, away_entrant_id: null, home_slot_label: null, away_slot_label: null,
    scheduled_at: null, venue: null, court_label: null, venue_name: null, court_name: null, status: "scheduled", outcome: null, summary: null, last_seq: null, ...over,
  }) as PublicFixture;

const model = (reset: Partial<PublicFixture> | null, locale: Locale = "en") =>
  buildDrawModel(
    {
      stages: [{ id: "s1", seq: 1, name: "Finals" }],
      pools: [],
      fixtures: [
        F({ id: "gf", round_no: 9, lane: "GF", ext_key: "gf", home_entrant_id: "e1", away_entrant_id: "e2" }),
        ...(reset === null ? [] : [F({ id: "gfr", round_no: 10, lane: "GF", ext_key: "gf-reset", ...reset })]),
      ],
      entrantNames: { e1: "Lions", e2: "Tigers" },
      poolText: (k) => k,
    },
    lookupFor(locale),
  );
const rows = (m: ReturnType<typeof model>) => m.flatMap((g) => g.pools.flatMap((p) => p.rounds.flatMap((r) => r.fixtures)));

describe("W6 T11 fix round 1 (I1) - the poster's draw model of an 'if needed' reset", () => {
  it("the 'if needed' reset's row holds the word in the org's locale and no away side, in every locale; the grand final beside it is unmarked", () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as Locale[]) {
      const r = rows(model({}, locale));
      expect(r.length, `${locale}: anti-vacuity: both lines`).toBe(2);
      const reset = r.find((x) => x.id === "gfr")!;
      expect(reset, locale).toEqual({ id: "gfr", home: WORDS[locale], away: "", ifNeeded: true });
      expect(WORDS[locale].length, locale).toBeGreaterThan(0);
      expect(r.find((x) => x.id === "gf"), `${locale}: the ordinary row`).toEqual({ id: "gf", home: "Lions", away: "Tigers" });
      checked++;
    }
    expect(checked, "four locales").toBe(4);
    expect(new Set(Object.values(WORDS)).size, "four distinct words").toBe(4);
  });

  it("the other forms: owed prints its two names unmarked; the not-needed reset has no row; a reset-less stage has none to mark", () => {
    const owed = rows(model({ home_entrant_id: "e2", away_entrant_id: "e1" })).find((x) => x.id === "gfr");
    expect(owed).toEqual({ id: "gfr", home: "Tigers", away: "Lions" });
    expect(rows(model({ status: "abandoned" })).map((x) => x.id), "not owed: dropped").toEqual(["gf"]);
    expect(rows(model(null)).map((x) => x.id)).toEqual(["gf"]);
  });

  it("told by the key: a seatless scheduled line under another key keeps the slot labels it always had (GF1 before the semi-finals)", () => {
    const r = rows(model({ ext_key: "gf", home_slot_label: { key: "slot.winner_group", params: { g: "A" } }, away_slot_label: { key: "slot.runner_up_group", params: { g: "B" } } }));
    const line = r.find((x) => x.id === "gfr")!;
    expect(line.ifNeeded, "not the reset").toBeUndefined();
    expect(line.home).not.toBe(WORDS.en);
  });
});
