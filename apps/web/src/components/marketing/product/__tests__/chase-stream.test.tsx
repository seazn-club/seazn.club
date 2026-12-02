// The demo's stream tile (chase-stream.tsx): the cricket broadcast design drawn for the marketing pages. Server render, no DOM:
// what a visitor sees before script runs, in every state and in every locale; plus the guard that the marketing copy of the
// design's look still IS the design's look (cricket.css is the source of truth, read here, never retyped). Fit at phone widths
// is proven in the browser (marketing-product.spec.ts).
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";
import { ChaseStream, TILE, shownState, type StreamState } from "../chase-stream";
import { MOMENTS, chaseDemoLabels } from "../chase-demo-labels";
import { BATTERS, BOWLERS, CHASE, ballsLeft, chaseOver, needText, openingChase, oversText, requiredRate, tap, type ChaseKey, type ChaseState } from "@/lib/marketing/cricket-chase";
import { BALLS_PER_OVER } from "@/lib/marketing/cricket-chase-rules";
import { LOCALES, type Dict } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";
import enPublic from "@/dictionaries/en/public.json";
import frPublic from "@/dictionaries/fr/public.json";
import esPublic from "@/dictionaries/es/public.json";
import nlPublic from "@/dictionaries/nl/public.json";

const DICTS = { en, fr, es, nl } as unknown as Record<string, Dict>;
const PUBLIC = { en: enPublic, fr: frPublic, es: esPublic, nl: nlPublic } as unknown as Record<string, Record<string, string>>;
const TEAMS = { batting: "Thorpe Bay Tigers", bowling: "Southend Blue Blazers" };
const labels = (lang: string) => chaseDemoLabels(DICTS[lang]!, PUBLIC[lang] as unknown as Dict);
const play = (keys: ChaseKey[]) => keys.reduce<ChaseState>((s, k) => tap(s, k, BALLS_PER_OVER), openingChase());
const draw = (state: StreamState, s: ChaseState, lang = "en") => {
  const end = chaseOver(s);
  const winner = end === "won" ? TEAMS.batting : end === "allOut" ? TEAMS.bowling : null;
  return renderToStaticMarkup(<ChaseStream state={state} s={s} l={labels(lang)} teams={TEAMS} ballsPerOver={BALLS_PER_OVER} pulse={0} winner={winner} />);
};
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const count = (html: string, needle: string) => html.split(needle).length - 1;
const surname = (full: string) => full.slice(full.indexOf(" ") + 1);

describe("ChaseStream: the live strip", () => {
  it.each(LOCALES.map((l) => [l]))("%s: the opening strip draws the crease, the plate and the bowler from the chase state", (lang) => {
    const s = openingChase();
    const html = draw("live", s, lang);
    const l = labels(lang);
    // the batters: two rows, the one on strike first and marked, each with his runs and balls
    expect(count(html, 'data-testid="chase-batter"')).toBe(2);
    expect(html.indexOf('data-on-strike="1"')).toBeLessThan(html.indexOf('data-on-strike="0"'));
    for (const b of s.crease) {
      expect(html).toContain(surname(BATTERS[b.order]!));
      expect(html).toContain(`>${b.runs}<`);
      expect(html).toContain(`(${b.balls})`);
    }
    // the plate: the batting side's code, the score as the strip draws it (a dash), the overs, and the engine-length chase note
    expect(html).toContain('data-testid="chase-stream-score">27-2<');
    expect(html).toContain(`data-testid="chase-stream-overs">${oversText(s.balls, BALLS_PER_OVER)}<`);
    expect(html).toContain(">THO<");
    const note = plain(html.slice(html.indexOf('data-testid="chase-stream-need"')));
    expect(note).toContain(`${needText(s).runs}`);
    expect(note).toContain(`${ballsLeft(s, BALLS_PER_OVER)}`);
    expect(note).toContain(requiredRate(s, BALLS_PER_OVER)!.toFixed(2));
    expect(note).toContain(l["cx.rrr"]);
    // the bowler of this over, his figures, and one chip per ball of the over
    const sp = s.spells[s.bowler]!;
    expect(html).toContain(surname(BOWLERS[s.bowler]!));
    expect(html).toContain(`>${sp.wkts}-${sp.runs} (${oversText(sp.balls, BALLS_PER_OVER)})<`);
    expect(count(html, 'data-testid="chase-chip"')).toBe(s.over.length);
    // no banner, no card, no scene, before a tap
    for (const gone of ['data-testid="chase-moment"', 'data-testid="chase-out"', 'data-testid="chase-over-card"', 'data-testid="chase-scene"']) expect(html, gone).not.toContain(gone);
    expect(html).not.toMatch(/\{[a-z]+\}/); // no unfilled placeholder
  });

  it("a six, a four and a wicket each raise their own banner, worded by the overlay's dictionary", () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const pub = PUBLIC[lang]!;
      for (const [key, kind, word] of [["6", "six", pub["overlay.moment.six"]], ["4", "four", pub["overlay.moment.four"]], ["out", "out", pub["overlay.moment.wicket"]]] as const) {
        const html = draw("live", play([key]), lang);
        expect(html, `${lang} ${kind}`).toContain(`data-moment="${kind}"`);
        expect(html).toContain(`mkp-cx-event--${kind}`);
        expect(plain(html.slice(html.indexOf('data-testid="chase-moment"')))).toContain(word);
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * 3);
  });

  it("only a wicket brings the out panel: who went, his figures, how, and the bowler", () => {
    const s = play(["out"]);
    const html = draw("live", s);
    const went = s.lastOut!;
    expect(html).toContain('data-testid="chase-out"');
    const panel = plain(html.slice(html.indexOf('data-testid="chase-out"'), html.indexOf('data-testid="chase-strip"')));
    expect(panel).toContain(surname(BATTERS[went.order]!));
    expect(panel).toContain(`${went.runs} (${went.balls})`);
    expect(panel).toContain(`BOWLED · ${BOWLERS[s.bowler]!.toUpperCase()}`);
    expect(panel).toContain(PUBLIC.en!["overlay.moment.out"]);
    for (const key of ["4", "6", "1"] as const) expect(draw("live", play([key])), key).not.toContain('data-testid="chase-out"');
    // the strip shows the new batter in his place
    expect(html).toContain(surname(BATTERS[s.crease[0]!.order]!));
  });

  it("the over's last ball brings the end-of-over card with its runs and chips; a ball before it, none", () => {
    const keys: ChaseKey[] = ["2", "4", "0", "1", "2"];
    const s = play(keys);
    const html = draw("live", s);
    expect(html).toContain('data-testid="chase-over-card"');
    expect(html).toContain('data-over="4"');
    const card = html.slice(html.indexOf('data-testid="chase-over-card"'), html.indexOf('data-testid="chase-strip"'));
    // runs in the over: the ball already on the strip (1), then 2 + 4 + 0 + 1 + 2
    expect(plain(card)).toContain(`${1 + 2 + 4 + 0 + 1 + 2}`);
    expect(count(card, "mkp-cx-chip ")).toBe(s.over.length);
    expect(draw("live", play(keys.slice(0, -1)))).not.toContain('data-testid="chase-over-card"');
    // a boundary on that last ball: both, the card marked to sit above the banner
    const both = draw("live", play(["2", "4", "0", "1", "6"]));
    expect(both).toContain('data-testid="chase-moment"');
    expect(both).toContain("mkp-cx-card mkp-cx-card--up");
    expect(html).not.toContain("mkp-cx-card--up");
  });

  it("a wide is an outlined chip and no ball; the chase won says who won on the plate", () => {
    const html = draw("live", play(["wide"]));
    expect(html).toContain('data-kind="extra"');
    expect(html).toContain(">Wd<");
    let s = openingChase();
    while (!chaseOver(s)) s = tap(s, "6", BALLS_PER_OVER);
    const won = draw("live", s);
    expect(plain(won.slice(won.indexOf('data-testid="chase-stream-need"')))).toContain(labels("en")["mc.won"].replace("{team}", TEAMS.batting));
  });
});

describe("ChaseStream: the scenes", () => {
  it("Starting soon draws the upcoming card and an empty strip: no crease, no score, no bowler", () => {
    for (const lang of LOCALES) {
      const html = draw("soon", openingChase(), lang);
      const pub = PUBLIC[lang]!;
      expect(html, lang).toContain('data-scene="upcoming"');
      const scene = plain(html.slice(html.indexOf('data-scene="upcoming"'), html.indexOf('data-testid="chase-strip"')));
      for (const w of [pub["overlay.scene.startsIn"], pub["overlay.scene.count.hours"], pub["overlay.scene.count.minutes"], pub["overlay.scene.count.seconds"], pub["overlay.slate.vs"], TEAMS.batting, TEAMS.bowling]) expect(scene, `${lang} ${w}`).toContain(w);
      expect(html).toContain("mkp-cx-strip"); // the strip's shell is still drawn
      for (const gone of ['data-testid="chase-batter"', 'data-testid="chase-stream-score"', 'data-testid="chase-figures"', 'data-testid="chase-chip"']) expect(html, `${lang} ${gone}`).not.toContain(gone);
    }
  });

  it("Reconnecting draws its card with the overlay's own score line, over the strip's last good numbers", () => {
    for (const lang of LOCALES) {
      const s = play(["4"]);
      const html = draw("recon", s, lang);
      expect(html, lang).toContain('data-scene="reconnecting"');
      expect(plain(html)).toContain(PUBLIC[lang]!["overlay.scene.reconnecting.scoreLine"]);
      expect(html).toContain(`data-testid="chase-stream-score">${s.runs}-${s.wkts}<`);
      expect(count(html, 'data-testid="chase-batter"')).toBe(2);
    }
  });

  // Final is the design's RESULT card (ResultCard: the RESULT word, the result sentence, both totals, the winner's marked
  // lime), drawn only once the chase is decided: the "Stream ended" card is the compositor's and the compositor is dormant.
  // First innings 48 for 3 in 20 overs: the target is 49 (CHASE.target), the declared opening score.
  const won = () => play(["6", "6", "6", "6"]); // 27 + 24 = 51 >= 49: the chasing side wins
  const allOut = () => play(Array<ChaseKey>(8).fill("out")); // 2 down + 8 more = 10: the bowling side wins

  it("Final of a won chase is the Result card: RESULT, the result sentence, both totals, the chasing side's total in lime", () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const pub = PUBLIC[lang]!;
      const html = draw("final", won(), lang);
      expect(html, lang).toContain('data-scene="result"');
      expect(html).toContain('data-stream-state="final"');
      expect(plain(html.slice(html.indexOf('data-testid="chase-result-pill"'), html.indexOf('data-testid="chase-strip"')))).toContain(pub["overlay.slate.pillResult"]);
      expect(html).toContain(`data-testid="chase-result-headline">${labels(lang)["mc.won"].replace("{team}", TEAMS.batting)}<`);
      // both totals: the chase as it ended (51-2 after four sixes, 3.1 overs plus the four balls) and the first innings
      expect(plain(html)).toContain(`${CHASE.opening.runs + 24}-${CHASE.opening.wkts}`);
      expect(plain(html)).toContain(`${CHASE.target - 1}-3`);
      // the leader is the chasing side, the FIRST box
      const boxes = html.split('class="mkp-cx-box"').slice(1);
      expect(boxes, lang).toHaveLength(2);
      expect(boxes[0]).toContain('data-led="true"');
      expect(boxes[1]).toContain('data-led="false"');
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("Final of a chase that ran out of wickets names the bowling side and marks its total instead", () => {
    const s = allOut();
    expect(chaseOver(s)).toBe("allOut");
    for (const lang of LOCALES) {
      const html = draw("final", s, lang);
      expect(html, lang).toContain('data-scene="result"');
      expect(html).toContain(`data-testid="chase-result-headline">${labels(lang)["mc.won"].replace("{team}", TEAMS.bowling)}<`);
      const boxes = html.split('class="mkp-cx-box"').slice(1);
      expect(boxes[0]).toContain('data-led="false"');
      expect(boxes[1]).toContain('data-led="true"');
      expect(plain(html)).toContain(`${CHASE.opening.runs}-10`); // no run came off the eight wickets
    }
  });

  it("an undecided chase has no Final: asking for it draws Live, as the phone and OBS would", () => {
    const open = draw("final", openingChase());
    expect(open).toContain('data-stream-state="live"');
    expect(open).toContain('data-testid="chase-batter"');
    expect(open).not.toContain('data-testid="chase-scene"');
    expect(open).not.toContain('data-led=');
    // the badge words Live too, not Final
    expect(open).toContain(`data-testid="chase-stream-state">${labels("en")["stream.live"]}<`);
  });

  it("shownState: Final needs a decided chase, every other state stands as asked", () => {
    let checked = 0;
    for (const state of ["soon", "live", "recon", "final"] as const) {
      for (const decided of [false, true]) {
        // the expected value is the rule as the overlay states it, not a call into the function: only Final-undecided moves
        const want = state === "final" && !decided ? "live" : state;
        expect(shownState(state, decided), `${state} decided=${decided}`).toBe(want);
        checked++;
      }
    }
    expect(checked).toBe(8);
  });

  it("a scene never brings a banner, an out panel or the over card, even when the last ball was one", () => {
    let checked = 0;
    // a six that ends the over (banner + card) and a wicket (banner + out panel): the live state shows them, a scene does not
    for (const keys of [["2", "4", "0", "1", "6"], ["out"]] as ChaseKey[][]) {
      const live = draw("live", play(keys));
      expect(live, keys.join()).toContain('data-testid="chase-moment"');
      for (const state of ["soon", "recon"] as const) {
        const html = draw(state, play(keys));
        for (const gone of ['data-testid="chase-moment"', 'data-testid="chase-out"', 'data-testid="chase-over-card"']) expect(html, `${state} ${keys.join()} ${gone}`).not.toContain(gone);
        checked++;
      }
    }
    // Final needs a decided chase: one ended by a six (the winning ball is a boundary) and one ended by a wicket
    for (const decided of [won(), allOut()]) {
      expect(draw("live", decided), "the decided chase's last ball is a banner in Live").toContain('data-testid="chase-moment"');
      const html = draw("final", decided);
      for (const gone of ['data-testid="chase-moment"', 'data-testid="chase-out"', 'data-testid="chase-over-card"']) expect(html, `final ${gone}`).not.toContain(gone);
      checked++;
    }
    expect(checked).toBe(6);
  });

  it("every state words its badge from the page's own state labels", () => {
    for (const lang of LOCALES) {
      const l = labels(lang);
      for (const state of ["soon", "live", "recon", "final"] as const) {
        const html = draw(state, state === "final" ? won() : openingChase(), lang);
        expect(html).toContain(`data-stream-state="${state}"`);
        expect(html).toContain(`data-testid="chase-stream-state">${l[`stream.${state}`]}<`);
      }
    }
  });

  // Hand-worked from the opening (Calloway 14 (11) on strike, Whitlock 9 (7), 19 balls bowled: the over has one ball), with the
  // numbers typed here, not asked of the model: five dots finish the over (ball 24) and the batters cross at the end of it.
  it("the batters cross at the end of an over, and cross back when the over's last ball was a single", () => {
    const row = (html: string, on: "1" | "0") => plain(html.slice(html.indexOf(`data-on-strike="${on}"`), html.indexOf("</div>", html.indexOf(`data-on-strike="${on}"`))));
    // five dots: Calloway faces all five (14 off 16 balls) and the over ends, so Whitlock (9 off 7) is now on strike
    const dots = draw("live", play(["0", "0", "0", "0", "0"]));
    expect(row(dots, "1")).toContain("Whitlock");
    expect(row(dots, "1")).toContain("9 (7)");
    expect(row(dots, "0")).toContain("Calloway");
    expect(row(dots, "0")).toContain("14 (16)");
    // four dots then a single: one run off the bat crosses them, the end of the over crosses them back: Calloway 15 (16) stays on strike
    const single = draw("live", play(["0", "0", "0", "0", "1"]));
    expect(row(single, "1")).toContain("Calloway");
    expect(row(single, "1")).toContain("15 (16)");
    expect(row(single, "0")).toContain("Whitlock");
    expect(row(single, "0")).toContain("9 (7)");
  });
});

describe("ChaseStream: every word is the overlay's own", () => {
  it("each label the strip, banner, cards and scenes print is the overlay dictionary's entry, in every locale", () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const l = labels(lang) as Record<string, string>;
      for (const [label, key] of Object.entries(MOMENTS)) {
        const entry = PUBLIC[lang]![key];
        expect(entry, `${lang} ${key}`).toBeTruthy();
        expect(l[label], `${lang} ${label}`).toBe(entry);
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * Object.keys(MOMENTS).length);
    expect(Object.keys(MOMENTS).length).toBeGreaterThanOrEqual(20);
  });
});

// The marketing copy of the cricket design (product.css `.mkp-cx*`) is NOT an import of `cricket.css`, so nothing but this test
// keeps it the same look. Every value is READ from `cricket.css` (the source of truth) and from product.css; the only thing
// written here is which rule of one answers to which rule of the other.
describe("the marketing strip keeps the cricket design's look (cricket.css is the source)", () => {
  const src = path.resolve(__dirname, "../../../..");
  const cricket = fs.readFileSync(path.join(src, "components/overlay/designs/cricket/cricket.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const product = fs.readFileSync(path.join(src, "components/marketing/product/product.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  /** The value a rule declares for a property: the first rule whose selector list names `selector` and sets `prop`. */
  const declared = (css: string, selector: string, prop: string): string => {
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!m[1]!.split(",").map((x) => x.trim()).includes(selector)) continue;
      for (const d of m[2]!.split(";")) {
        const at = d.indexOf(":");
        if (at > 0 && d.slice(0, at).trim() === prop) return d.slice(at + 1).trim();
      }
    }
    throw new Error(`${selector} { ${prop} } not found`);
  };
  const norm = (v: string) => v.replace(/\s+/g, "").replace(/(^|[^\d])0\./g, "$1.").toLowerCase();
  /** The arguments of `linear-gradient(a, b)`, split at the top level. */
  const gradient = (v: string): string[] => {
    const inner = /^linear-gradient\((.*)\)$/s.exec(v.trim())![1]!;
    const out: string[] = [];
    let depth = 0;
    let cur = "";
    for (const ch of inner) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        out.push(cur);
        cur = "";
      } else cur += ch;
    }
    return [...out, cur].map(norm);
  };
  /** The canvas px a declaration names: "144px", or the base of a fitted size, "calc(37.2px * var(--cx-fit, 1))". */
  const px = (v: string) => Number(/(-?[\d.]+)px/.exec(v.trim())![1]);
  /** `calc(N*var(--u))` -> N : one canvas px, scaled. */
  const scaled = (v: string) => Number(/^calc\((-?[\d.]+)\*var\(--u\)\)/.exec(v.trim())![1]);
  const token = (name: string) => declared(product, ".mkp-cx", name);

  it("the colours are the design's: the lime, orange and red, the ink, the plate and strip gradients, the chips", () => {
    let checked = 0;
    const same = (design: string, ours: string, what: string) => {
      expect(norm(ours), what).toBe(norm(design));
      checked++;
    };
    same(declared(cricket, ".cx-chip--four", "background"), token("--cx-lime"), "lime");
    same(declared(cricket, ".cx-chip--six", "background"), token("--cx-six"), "six orange");
    same(declared(cricket, ".cx-chip--wicket", "background"), token("--cx-wicket"), "wicket red");
    same(declared(cricket, ".cx-chip--four", "color"), token("--cx-ink"), "ink");
    same(declared(cricket, ".cx", "color"), token("--cx-cream"), "cream");
    same(declared(cricket, ".cx-nm", "color"), token("--cx-lav"), "lavender");
    same(declared(cricket, ".cx-sc em", "color"), token("--cx-mute"), "muted");
    same(declared(cricket, ".cx-chip--run", "background"), token("--cx-chip"), "run chip");
    same(declared(cricket, ".cx-chip--dot", "background"), token("--cx-dot"), "dot chip");
    same(declared(cricket, ".cx-card-body", "background"), token("--cx-card"), "card");
    same(declared(cricket, ".cx-bat", "border-right").split(/\s+/).at(-1)!, token("--cx-rule"), "rule");
    const plate = gradient(declared(cricket, ".cx-plate", "background"));
    same(plate[0]!, token("--cx-plate-a"), "plate top");
    same(plate[1]!, token("--cx-plate-b"), "plate bottom");
    const strip = gradient(declared(cricket, ".cx-strip", "background"));
    same(strip[0]!, token("--cx-strip-a"), "strip top");
    same(strip[1]!, token("--cx-strip-b"), "strip bottom");
    // the Stream-ended scene's score boxes and its one line: the design's own lavender, box ink and rule, the line in capitals
    same(declared(cricket, ".cx-sn-fig", "color"), declared(product, ".mkp-cx-fig", "color"), "scene figure");
    same(declared(cricket, ".cx-sn-fig span", "color"), declared(product, ".mkp-cx-fig span", "color"), "scene figure's overs");
    // the Result card's context word and its headline: the design's orange and cream, both in capitals
    same(declared(cricket, ".cx-sn-ctx", "color"), token("--cx-six"), "result context word");
    same(declared(cricket, ".cx-sn-ctx", "text-transform"), declared(product, ".mkp-cx-ctx", "text-transform"), "result context in capitals");
    same(declared(cricket, ".cx-sn-head", "color"), token("--cx-cream"), "result headline");
    same(declared(cricket, ".cx-sn-head", "text-transform"), declared(product, ".mkp-cx-head", "text-transform"), "result headline in capitals");
    same(declared(cricket, ".cx-sn-box", "background"), declared(product, ".mkp-cx-box", "background"), "scene box ink");
    same(declared(cricket, ".cx-sn-box", "border-top").split(/\s+/).at(-1)!, declared(product, ".mkp-cx-box", "border-top").split(/\s+/).at(-1)!, "scene box rule");
    same(declared(cricket, ".cx-sn-box[data-led=\"true\"]", "border-top-color"), token("--cx-lime"), "the leading box's rule is the lime");
    same(declared(cricket, ".cx-sn--reconnecting .cx-sn-line", "color"), token("--cx-cream"), "the Reconnecting line is cream");
    // the two scene tiles' colours are the design's fallback pair (scene-parts.tsx), not a pair typed twice
    const sceneParts = fs.readFileSync(path.join(src, "components/overlay/designs/cricket/scene-parts.tsx"), "utf8");
    const pair = /FALLBACK_TILE\s*=\s*\[\s*"(#[0-9a-f]{6})",\s*"(#[0-9a-f]{6})"\s*\]/i.exec(sceneParts)!;
    expect([...TILE]).toEqual([pair[1], pair[2]]);
    checked += 2;
    expect(checked).toBeGreaterThanOrEqual(27);
  });

  it("the geometry is the design's canvas px, scaled: the strip, the plate, the rows, the chips, the banner", () => {
    const pairs: [string, string, string, string][] = [
      [".cx-strip", "height", ".mkp-cx-strip", "height"],
      [".cx-plate", "width", ".mkp-cx-plate", "width"],
      [".cx-plate", "height", ".mkp-cx-plate", "height"],
      [".cx-total", "height", ".mkp-cx-total", "height"],
      [".cx-score", "font-size", ".mkp-cx-score", "font-size"],
      [".cx-team", "font-size", ".mkp-cx-tm", "font-size"],
      [".cx-overs", "font-size", ".mkp-cx-overs", "font-size"],
      [".cx-note-text", "font-size", ".mkp-cx-note", "font-size"],
      [".cx-nm", "font-size", ".mkp-cx-nm", "font-size"],
      [".cx-sc", "font-size", ".mkp-cx-sc", "font-size"],
      [".cx-chip", "width", ".mkp-cx-chip", "width"],
      [".cx-chip", "font-size", ".mkp-cx-chip", "font-size"],
      [".cx-brow", "height", ".mkp-cx-row", "height"],
      [".cx-dots", "height", ".mkp-cx-dots", "height"],
      [".cx-ev-band", "height", ".mkp-cx-event", "height"],
      [".cx-ev-word", "font-size", ".mkp-cx-word", "font-size"],
      [".cx-out", "width", ".mkp-cx-out", "width"],
      [".cx-card--over", "width", ".mkp-cx-card", "width"],
      [".cx-sn-ctx", "font-size", ".mkp-cx-ctx", "font-size"],
      [".cx-sn-head", "font-size", ".mkp-cx-head", "font-size"],
    ];
    let checked = 0;
    for (const [dSel, dProp, oSel, oProp] of pairs) {
      expect(scaled(declared(product, oSel, oProp)), `${oSel} ${oProp} is ${dSel} ${dProp}`).toBe(px(declared(cricket, dSel, dProp)));
      checked++;
    }
    expect(checked).toBe(pairs.length);
  });

  it("a scene card and the over card clear the raised plate by the design's own floors", async () => {
    // The scene plate ends at the design's SCENE_FLOOR_PX (the plate's top less the card clearance), counted from the frame's floor.
    const { SCENE_FLOOR_PX } = await import("@/components/overlay/designs/cricket/cricket-design");
    const CANVAS_H = 1080;
    expect(scaled(token("--cx-floor"))).toBeCloseTo(CANVAS_H - SCENE_FLOOR_PX, 6);
    // The over card sits at the design's `bottom: 192px`: the strip (144) and 48 more.
    expect(px(declared(cricket, ".cx-card", "bottom"))).toBe(scaled(token("--cx-stack")) + 48);
    expect(scaled(declared(product, ".mkp-cx-card", "bottom").replace(/^calc\(var\(--cx-stack\) \+ ([\d.]+)\*var\(--u\)\)$/, "calc($1*var(--u))"))).toBe(48);
  });

  // PR 2 review M3: on a phone `--u` sits on its floor, so a size written as N*u is N times that floor in real pixels. The bar is
  // the reviewer's: the note and the chips at least 9px, the names at least 10px, and the small kickers and figures 9px. The floors
  // below are those requirements, typed once; the sizes are read from the narrow block, never retyped.
  it("on a phone frame the type is readable: each size, at the --u floor, meets the floor for what it prints", () => {
    const floorPx = Number(/,\s*([\d.]+)px\)$/.exec(token("--u"))![1]);
    expect(floorPx, "the --u floor is read from the stylesheet").toBeGreaterThan(0);
    const open = product.indexOf("{", product.indexOf("@container (max-width:599.98px)"));
    let depth = 0;
    let close = -1;
    for (let i = open; i < product.length && close < 0; i++) {
      if (product[i] === "{") depth++;
      else if (product[i] === "}" && --depth === 0) close = i;
    }
    expect(close, "the narrow block has a matching close").toBeGreaterThan(open);
    const narrow = product.slice(open + 1, close);
    const MIN: [string, number][] = [
      [".mkp-cx-note", 9],
      [".mkp-cx-chip", 9],
      [".mkp-cx-chip--dot", 9],
      [".mkp-cx-ochips .mkp-cx-chip", 9],
      [".mkp-cx-ochips .mkp-cx-chip--extra", 9],
      [".mkp-cx-nm", 10],
      [".mkp-cx-tname--big", 10],
      [".mkp-cx-startsin", 9],
      [".mkp-cx-kick", 9],
      [".mkp-cx-ctx", 9],
      [".mkp-cx-out-l2", 9],
      [".mkp-cx-sc em", 9],
      [".mkp-cx-fig span", 9],
      [".mkp-cx-runsb span", 9],
    ];
    let checked = 0;
    for (const [selector, min] of MIN) {
      const size = scaled(declared(narrow, selector, "font-size")) * floorPx;
      expect(size, `${selector} is ${size}px on a phone`).toBeGreaterThanOrEqual(min);
      checked++;
    }
    expect(checked).toBe(MIN.length);
  });

  // CI (Linux) measured a 10px name's line box at 15px against a 13px row, so every row's text ran 1px over both edges: `normal` is
  // the platform's metrics, not ours. The phone block sets the line height itself, and these are the sums it must keep: a name's line
  // box plus half a pixel each side fits the row, two rows and their gap fit the panel, the panel fits the strip.
  it("on a phone frame the strip's rows hold their text: a set line height, room to spare, and the rows fit their panel and strip", () => {
    const open = product.indexOf("{", product.indexOf("@container (max-width:599.98px)"));
    let depth = 0;
    let close = -1;
    for (let i = open; i < product.length && close < 0; i++) {
      if (product[i] === "{") depth++;
      else if (product[i] === "}" && --depth === 0) close = i;
    }
    const narrow = product.slice(open + 1, close);
    const floorPx = Number(/,\s*([\d.]+)px\)$/.exec(token("--u"))![1]);
    const SPARE = 0.5 / floorPx; // half a pixel on a phone, in canvas units: the sweep's own tolerance
    const lineHeight = Number(declared(narrow, ".mkp-cx", "line-height"));
    expect(lineHeight, "the phone block sets a unitless line height").toBeGreaterThan(0);
    const row = scaled(declared(narrow, ".mkp-cx-row", "height"));
    const bowlRow = scaled(declared(narrow, ".mkp-cx-bowl .mkp-cx-row", "height"));
    const dots = scaled(declared(narrow, ".mkp-cx-dots", "height"));
    const gap = scaled(declared(product, ".mkp-cx-bat", "gap"));
    const panel = scaled(declared(narrow, ".mkp-cx-bat", "height"));
    const bowlPanel = scaled(declared(narrow, ".mkp-cx-bowl", "height"));
    const strip = scaled(declared(narrow, ".mkp-cx-strip", "height")) - scaled(declared(product, ".mkp-cx-strip", "border-top").split(/\s+/)[0]!);
    let checked = 0;
    // the texts that sit in a row: the name (set in the phone block), the score and the dots' row (declared at the base size)
    for (const [what, size, height] of [
      ["name", scaled(declared(narrow, ".mkp-cx-nm", "font-size")), row],
      ["score", scaled(declared(product, ".mkp-cx-sc", "font-size")), row],
      ["bowler's name", scaled(declared(narrow, ".mkp-cx-nm", "font-size")), bowlRow],
    ] as const) {
      expect(size * lineHeight + 2 * SPARE, `a ${what} line box plus half a pixel each side fits its ${height}u row`).toBeLessThanOrEqual(height + 1e-9);
      checked++;
    }
    expect(2 * row + gap, "the batters' two rows and their gap fit the panel").toBeLessThanOrEqual(panel);
    expect(bowlRow + dots + gap, "the bowler's row, the dots and their gap fit the panel").toBeLessThanOrEqual(bowlPanel);
    expect(Math.max(panel, bowlPanel), "the panels fit inside the strip").toBeLessThanOrEqual(strip);
    checked += 3;
    expect(checked).toBe(6);
  });
});
