// W2b Task 13 fix round 2 (re-review N-1) — the console's stream PREVIEW renders `OverlayStage` with the loader's
// SLICED public dictionary (`stream.overlayDict`, server/stream-panel-context.ts), not the whole namespace the
// `/overlay` page holds. The stage builds its forfeit copy from that dict, so a slice of `overlay.*` alone put the RAW
// key "forfeit.sentence.walkover" on air in the preview. The dict here is built by the loader's OWN filter
// (`overlayDictOf`), over the real en public.json — so a slice that drops a key the copy reads fails here.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { OverlayStage } from "../overlay-stage";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { OVERLAY_MATCH_CENTRE_KEYS, overlayDictOf } from "@/lib/overlay-dict";
import { readdirSync, statSync } from "node:fs";
import { FORFEIT_SENTENCE_KEYS, FORFEIT_TAG_KEYS } from "@/lib/forfeit-tag";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC: Record<string, string> = JSON.parse(readFileSync(join(HERE, "../../../dictionaries/en/public.json"), "utf8"));
const PREVIEW_DICT = overlayDictOf(PUBLIC);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const render = (outcome: OverlayLiveData["outcome"]): string =>
  renderToStaticMarkup(
    <OverlayStage
      fixtureId="f1"
      initial={{ status: "forfeited", summary: { perSide: [] }, outcome, lastSeq: 2, venueTz: "UTC" } as unknown as OverlayLiveData}
      realtime={false}
      // A sport on the other design (carrom): its Result card's headline is the sentence (`designs/other/scene-view.ts`).
      sportKey="carrom"
      sides={[
        { id: "home", name: "Milton Keynes Rovers" },
        { id: "away", name: "Northbridge Athletic" },
      ]}
      startLabel={null}
      dict={PREVIEW_DICT}
      decidedTemplates={decidedOutcomeTemplates((k) => k)}
    />,
  );

describe("the console stream preview's sliced dictionary carries the forfeit words (W2b T13 re-review N-1)", () => {
  it("every key the forfeit copy reads survives the slice, each with the public dictionary's own words", () => {
    let checked = 0;
    for (const key of [...FORFEIT_TAG_KEYS, ...FORFEIT_SENTENCE_KEYS]) {
      expect(PUBLIC[key], `premise: public.json has ${key}`).toBeTruthy();
      expect(PREVIEW_DICT[key], key).toBe(PUBLIC[key]);
      checked++;
    }
    expect(checked, "tag and sentence keys checked").toBeGreaterThanOrEqual(10);
    // The slice stays a slice: exactly `overlay.*` plus the copy's keys, nothing else of the public catalogue.
    const copyKeys = new Set<string>([...FORFEIT_TAG_KEYS, ...FORFEIT_SENTENCE_KEYS, ...OVERLAY_MATCH_CENTRE_KEYS]);
    const stray = Object.keys(PREVIEW_DICT).filter((k) => !k.startsWith("overlay.") && !copyKeys.has(k));
    expect(stray).toEqual([]);
    expect(Object.keys(PREVIEW_DICT).filter((k) => k.startsWith("overlay.")).length, "the overlay's own words still ship").toBeGreaterThan(0);
    // A slice, not the catalogue: under a THIRD of the public dictionary. This was `/ 4` and is not restored, for a reason that is a measurement: the
    // slice stood at 24.8 % of the catalogue before G6 (two keys under that line), and G6's nine result words plus the three match-centre words its cards
    // read put it at 25.7 % - the overlay namespace grows with each design. The stray check above ("exactly `overlay.*` + the declared copy keys, nothing
    // else") is the real guard that it stays a slice; this ratio only catches the whole catalogue being shipped.
    expect(Object.keys(PREVIEW_DICT).length).toBeLessThan(Object.keys(PUBLIC).length / 3);
  });

  it("every dictionary key a design's source reads outside `overlay.*` is in the slice (derived from the SOURCE, not a typed list), each with the public words", () => {
    // The designs the preview can draw: the shared card, both group designs, cricket, the core. A string literal that is a key of the public catalogue
    // and is not `overlay.*` is a word the preview must carry - a key read through a variable (`msg(KEY)`) is found as its literal all the same.
    const root = join(HERE, "..");
    const walk = (dir: string, out: string[]): string[] => {
      for (const e of readdirSync(dir)) {
        const p = join(dir, e);
        if (statSync(p).isDirectory()) {
          if (e !== "__tests__") walk(p, out);
        } else if (/\.(ts|tsx)$/.test(e)) out.push(p);
      }
      return out;
    };
    const files = ["designs/shared", "designs/clock-goal", "designs/set", "designs/cricket", "core"].flatMap((d) => walk(join(root, d), []));
    expect(files.length, "anti-vacuity: source files read").toBeGreaterThan(30);
    const read = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(/"([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_]+)+)"/g)) if (m[1]! in PUBLIC && !m[1]!.startsWith("overlay.")) read.add(m[1]!);
    const outside = [...read].filter((k) => !k.startsWith("forfeit."));
    expect(outside.sort(), "the non-overlay, non-forfeit keys the designs read are exactly the slice's match-centre words").toEqual([...OVERLAY_MATCH_CENTRE_KEYS].sort());
    for (const k of read) expect(PREVIEW_DICT[k], `${k} is in the preview's slice`).toBe(PUBLIC[k]);
    expect(read.size, "anti-vacuity: keys found").toBeGreaterThanOrEqual(OVERLAY_MATCH_CENTRE_KEYS.length);
  });

  it("a football and a tennis preview card say 'No result' and 'Match drawn' in words, never as the raw key (the sliced dictionary reaches the group designs' cards)", () => {
    let checked = 0;
    const sides: [{ id: string; name: string }, { id: string; name: string }] = [
      { id: "home", name: "Milton Keynes Rovers" },
      { id: "away", name: "Northbridge Athletic" },
    ];
    const row = (sportKey: string, status: string, outcome: OverlayLiveData["outcome"]): string =>
      renderToStaticMarkup(
        <OverlayStage
          fixtureId="f1"
          initial={{ status, summary: { perSide: [] }, outcome, lastSeq: 2, venueTz: "UTC" } as unknown as OverlayLiveData}
          realtime={false}
          sportKey={sportKey}
          sides={sides}
          startLabel={null}
          dict={PREVIEW_DICT}
          decidedTemplates={decidedOutcomeTemplates((k) => k)}
        />,
      );
    for (const sport of ["football", "tennis"]) {
      const abandoned = row(sport, "abandoned", null);
      expect(abandoned, `${sport}: the abandoned card draws a group card`).toContain('data-testid="gs-scene-card"');
      expect(abandoned, `${sport}: abandoned says No result`).toContain(esc(PUBLIC["matchCentre.result.no_result"]!));
      expect(abandoned, `${sport}: no raw key on air`).not.toMatch(/matchCentre\.|overlay\./);
      checked++;
    }
    const drawn = row("football", "finalized", { kind: "draw" } as never);
    expect(drawn).toContain(esc(PUBLIC["matchCentre.result.draw"]!));
    expect(drawn, "no raw key on air").not.toMatch(/matchCentre\.|overlay\./);
    checked++;
    expect(checked, "anti-vacuity: rows drawn").toBe(3);
  });

  it("a walkover and a double walkover read their sentences on air, and no raw `forfeit.` key, in the bug", () => {
    // One design pass: the bar (which named the loser by code) was deleted in per-sport overlay T1, so the stage draws
    // the bug, whose result band names the loser in full.
    const loser = "Northbridge Athletic";
    const walkover = render({ kind: "award", winner: "home", loser: "away", reason: "walkover" } as never);
    expect(walkover).toContain('data-design="default"');
    expect(walkover).toContain(esc(PUBLIC["forfeit.sentence.walkover"]!.replace("{loser}", loser)));
    expect(walkover, "a raw key on air").not.toMatch(/forfeit\.(tag|sentence)\./);
    const dw = render({ kind: "double_walkover" } as never);
    expect(dw).toContain(esc(PUBLIC["forfeit.sentence.doubleWalkover"]!));
    expect(dw, "a raw key on air").not.toMatch(/forfeit\.(tag|sentence)\./);
  });
});
