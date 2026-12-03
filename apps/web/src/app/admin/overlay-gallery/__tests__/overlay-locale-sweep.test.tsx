// R62 (owner 2026-11-30): every word the overlay draws is in the org's language. "A sweep renders every design × scene ×
// locale and fails on any English dictionary value appearing in a non-English render, names/numbers/codes excepted; it
// reports its count (0 = fail)."
//
// The renders are the staff gallery's — the REAL page and the REAL client component, so every design the table hands
// out, every sport, scene, state, moment sample, Result-card variant and sponsor slot the gallery declares — once per
// non-English locale on disk. Only each cell's overlay (`ovl-preview`) is read; the gallery's own chrome is not the
// broadcast.
//
// What counts as "an English dictionary value": every literal run (≥ 2 letters) of every `en` value the overlay's two
// dictionaries hold (`public`, which the stage reads, and `ui`, which the Result card's decided sentences come from),
// split at its `{placeholders}`, where that key's locale value DIFFERS — and that the locale itself never writes (a
// cognate such as "Set" is the locale's own word too). It is found only as a WHOLE run of words, never inside a longer
// word. Names are the gallery's own declared data (sides, the card's competition and stage, sponsor names) and are
// lifted out of the text before the scan; numbers and team codes are not dictionary values, so they never match.
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GALLERY_SPONSOR_CARDS } from "@/components/overlay/gallery-matrix";
import { GALLERY_SIDES, GALLERY_SLATE_META } from "@/server/overlay/gallery-snapshots";

const { resolveLocale } = vi.hoisted(() => ({ resolveLocale: vi.fn(async () => "en") }));
vi.mock("@/lib/admin", () => ({ requireStaff: vi.fn(async () => ({ id: "staff-1", is_staff: true })) }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale }));

const DICT = join(dirname(fileURLToPath(import.meta.url)), "../../../../dictionaries");
const LOCALES = readdirSync(DICT, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);
const NAMESPACES = ["public", "ui"] as const;
const dictOf = (locale: string): Record<string, string> =>
  Object.assign({}, ...NAMESPACES.map((ns) => JSON.parse(readFileSync(join(DICT, locale, `${ns}.json`), "utf8"))));

const LETTERS = /\p{L}/gu;
/** A word's edge punctuation and symbols (T1 re-review N2): "time:", "(Penalty)" and "runs." are the words "time",
 *  "Penalty" and "runs". Inner marks stay ("Kick-off", "don't"). */
const EDGE = /^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu;
/** The ONE tokenizer, on both sides (dictionary runs and drawn text): whitespace-split, edge punctuation stripped,
 *  case-folded — so a design's `.toUpperCase()` (or a CSS-free "HALF TIME" literal) cannot hide an English run. */
const wordsOf = (text: string): string[] =>
  text
    .split(/\s+/)
    .map((w) => w.replace(EDGE, "").toLowerCase())
    .filter((w) => w !== "");
/** A value's literal runs: split at its placeholders, tokenized, ≥ 2 letters each. */
const runsOf = (value: string): string[] =>
  value
    .split(/\{[^}]*\}/)
    .map((run) => wordsOf(run).join(" "))
    .filter((run) => (run.match(LETTERS) ?? []).length >= 2);

/** The English runs a `locale` render must not show: from keys whose value differs, less every run the locale itself
 *  writes as whole words anywhere in its own values (fr writes "Toss" inside "Toss en attente", so "Toss" is French
 *  too there). */
function forbiddenIn(locale: string, en: Record<string, string>): Set<string> {
  const own = dictOf(locale);
  const out = new Set<string>();
  for (const [key, value] of Object.entries(en)) {
    if (own[key] === value) continue;
    for (const run of runsOf(value)) out.add(run);
  }
  const longest = Math.max(1, ...[...out].map((run) => run.split(" ").length));
  for (const run of Object.values(own).flatMap(runsOf)) {
    const words = run.split(" ");
    for (let i = 0; i < words.length; i++) {
      let span = "";
      for (let j = i; j < Math.min(words.length, i + longest); j++) {
        span = j === i ? words[j]! : `${span} ${words[j]}`;
        out.delete(span);
      }
    }
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? m),
  );

/** Every piece of text a viewer can be given: text nodes, and the alt/aria-label/title attributes. */
function textsOf(html: string): string[] {
  const attrs = [...html.matchAll(/\s(?:alt|aria-label|title)="([^"]*)"/g)].map((m) => m[1]!);
  const nodes = html.split(/<[^>]*>/);
  return [...nodes, ...attrs].map((t) => decode(t).replace(/\s+/g, " ").trim()).filter((t) => t !== "");
}

/** The gallery's own declared names, longest first, so a long name is lifted before a name it contains. Each in both its
 *  cases: since the switch (T6b Step 5) cricket's cells reach this sweep, and its match tag draws the slate label and both
 *  side names UPPER-CASED in the markup — declared data, no dictionary value in either case (the cricket block below lifts
 *  them the same way). */
const DECLARED_NAMES = [
  ...GALLERY_SIDES.map((s) => s.name),
  GALLERY_SLATE_META.competition,
  GALLERY_SLATE_META.stage,
  ...GALLERY_SPONSOR_CARDS.map((c) => c.name),
];
const NAMES = [...DECLARED_NAMES, ...DECLARED_NAMES.map((n) => n.toUpperCase())].sort((a, b) => b.length - a.length);

function findElement(node: ReactNode, match: (el: ReactElement) => boolean): ReactElement | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, match);
      if (hit) return hit;
    }
    return undefined;
  }
  if (!isValidElement(node)) return undefined;
  if (match(node)) return node;
  return findElement((node.props as { children?: ReactNode }).children, match);
}

/** Each cell's overlay markup, in `locale`: the gallery page's own props, the overlay part of each figure only. */
async function renderOverlays(locale: string): Promise<{ cells: number; overlays: Map<string, string> }> {
  resolveLocale.mockResolvedValue(locale);
  const { OverlayGallery } = await import("../overlay-gallery");
  const { default: Page } = await import("../page");
  const tree = (await Page({ searchParams: Promise.resolve({}) })) as ReactElement;
  const gallery = findElement(tree, (el) => el.type === OverlayGallery);
  expect(gallery, "the page renders an <OverlayGallery>").toBeDefined();
  const props = gallery!.props as Parameters<typeof OverlayGallery>[0];
  const html = renderToStaticMarkup(<OverlayGallery {...props} />);
  const overlays = new Map<string, string>();
  for (const part of html.split("<figure").slice(1)) {
    const key = /data-gallery-cell="([^"]+)"/.exec(part)?.[1];
    const at = part.indexOf('data-testid="ovl-preview"');
    if (key === undefined || at < 0) continue;
    overlays.set(decode(key), part.slice(part.lastIndexOf("<", at), part.indexOf("</figure>")));
  }
  return { cells: props.cells.length, overlays };
}

describe("R62 — no English dictionary word on a non-English overlay", () => {
  const en = dictOf("en");
  const others = LOCALES.filter((l) => l !== "en");

  it("premise: the locales are on disk, and each has English runs it translates", () => {
    expect(others.length, "anti-vacuity: non-English locales").toBeGreaterThanOrEqual(3);
    for (const locale of others) expect(forbiddenIn(locale, en).size, locale).toBeGreaterThan(0);
  });

  it.each(LOCALES.filter((l) => l !== "en"))(
    "%s: every gallery overlay (design × sport × scene × state × moment × result × sponsor) draws none",
    async (locale) => {
      const forbidden = forbiddenIn(locale, en);
      const longest = Math.max(...[...forbidden].map((run) => run.split(" ").length));
      const { cells, overlays } = await renderOverlays(locale);
      expect(overlays.size, `${locale}: one overlay per declared cell`).toBe(cells);
      // Since the switch (T6b Step 5) the gallery reaches cricket's OWN design: every cricket cell draws it, counted.
      const cricketKeys = [...overlays.keys()].filter((k) => k.split("|")[1] === "cricket");
      const cricketDrawn = cricketKeys.filter((k) => overlays.get(k)!.includes('data-testid="cricket-design"'));
      expect(cricketKeys.length, "anti-vacuity: the gallery has cricket cells").toBeGreaterThan(0);
      expect(cricketDrawn, `${locale}: every cricket cell draws the cricket design`).toEqual(cricketKeys);
      let texts = 0;
      const hits: string[] = [];
      for (const [key, html] of overlays) {
        for (const raw of textsOf(html)) {
          let text = raw;
          for (const name of NAMES) text = text.split(name).join(" ");
          const words = wordsOf(text);
          texts++;
          for (let i = 0; i < words.length; i++) {
            for (let j = i + 1; j <= Math.min(words.length, i + longest); j++) {
              const run = words.slice(i, j).join(" ");
              if (forbidden.has(run)) hits.push(`${key}: "${run}" in "${raw.slice(0, 80)}"`);
            }
          }
        }
      }
      // vitest silences console here: the counts go to a file when asked (`R62_COUNTS_FILE`), and are asserted below.
      const line = `[R62] ${locale}: overlays ${overlays.size}, texts ${texts}, English runs watched ${forbidden.size}, hits ${hits.length}`;
      if (process.env.R62_COUNTS_FILE) appendFileSync(process.env.R62_COUNTS_FILE, `${line}\n`);
      expect(overlays.size, "anti-vacuity: overlays rendered").toBeGreaterThan(0);
      expect(texts, "anti-vacuity: texts scanned").toBeGreaterThan(0);
      const unique = [...new Set(hits)];
      expect(unique.length, `${line}\n${unique.slice(0, 40).join("\n")}`).toBe(0);
    },
    120_000,
  );
});

// Per-sport overlay T6a (R62, plan Step 5b): the CRICKET design's strip, moments and title lockup, every state × every
// non-English locale. Since the switch (T6b Step 5) the gallery above reaches cricket too, but only in the gallery's states;
// this block, kept, covers every state the cards and scenes can reach, and
// renders `CRICKET_DESIGN.Component` itself, over frames a REAL ledger produced through the loader's own steps, in the
// locale's own words (the page's `msg`; the moment rule run in that locale). Same tokenizer, same forbidden runs, the
// fixture's made-up names lifted (as the gallery's are), count reported, 0 checked = fail.
describe("R62 — the cricket design (T6a strip, moments, lockup; T6b cards, scenes and sponsor looks)", () => {
  const en = dictOf("en");
  const others = LOCALES.filter((l) => l !== "en");

  /** Every state T6a draws, in `locale`'s words. */
  async function cricketStates(locale: string): Promise<Map<string, string>> {
    const { CRICKET_DESIGN } = await import("@/components/overlay/designs/cricket/cricket-design");
    const f = await import("@/components/overlay/designs/cricket/__tests__/_cricket-frame");
    const msg = f.msgOf(locale);
    const draw = (frame: Parameters<typeof CRICKET_DESIGN.Component>[0]["frame"]) =>
      renderToStaticMarkup(<CRICKET_DESIGN.Component frame={frame} />);
    const out = new Map<string, string>();

    const l = new f.CricketLedger(f.T4);
    l.ball({ bat: 1 });
    l.ball({ wide: true });
    const four = l.ball({ bat: 4, boundary: 4 });
    const six = l.ball({ bat: 6, boundary: 6 });
    const wicket = l.ball({ out: true });
    const first = f.cricketFrame(l, { msg });
    out.set("steady, batting first", draw(first));
    for (const [name, seq] of [["four", four], ["six", six], ["wicket", wicket]] as const) {
      for (const moment of f.momentsAt(first, seq)) {
        for (const phase of ["in", "hold", "out"] as const) {
          out.set(`${name} ${moment.kind} ${phase}`, draw({ ...first, onAir: { kind: "moment", moment }, phase }));
        }
      }
    }
    const title = GALLERY_SPONSOR_CARDS.find((c) => c.tier === "title") ?? GALLERY_SPONSOR_CARDS[0]!;
    out.set("title lockup", draw({ ...first, titleSponsor: title }));
    out.set("title lockup under a match card", draw({ ...first, titleSponsor: title, scene: { scene: "reconnecting", card: "reconnecting" } }));
    out.set("reduced motion", draw({ ...first, reducedMotion: true, onAir: { kind: "moment", moment: f.momentsAt(first, four)[0]! } }));
    out.set("long names", draw(f.cricketFrame(l, { msg, names: f.STRESS_NAMES, sides: f.STRESS_SIDES })));

    const zero = new f.CricketLedger(f.T4);
    zero.dots(6);
    out.set("0 chips", draw(f.cricketFrame(zero, { msg })));
    for (let i = 0; i < 6; i++) zero.ball({ wide: true });
    zero.dots(5);
    out.set("11 chips", draw(f.cricketFrame(zero, { msg })));

    l.closeInnings();
    l.ball({ bat: 2 });
    const chase = f.cricketFrame(l, { msg });
    out.set("steady, chasing", draw(chase));
    const detail = (chase.live.summary as { detail: Record<string, unknown> }).detail;
    for (const source of ["dls", "manual"]) {
      const summary = { ...(chase.live.summary as object), detail: { ...detail, targetSource: source } };
      out.set(`chasing, ${source} target`, draw({ ...chase, live: { ...chase.live, summary: summary as never } }));
    }

    // T6b slice 1 — the cards, each the one its REAL producer raises on a real ledger, in `locale`'s words: the over card
    // (chasing: TO WIN and RRR; batting first: RUN RATE; one run: RUN; and the DLS / Revised markers), the batter card,
    // the innings card, the toss card, and the match tag that rides with the over and the innings cards.
    const c = await import("@/components/overlay/designs/cricket/__tests__/_card-frames");
    const slateMeta = GALLERY_SLATE_META;
    const tagged = (frame: Parameters<typeof draw>[0]) => ({ ...frame, matchTag: { text: "", visible: true } });
    const single = new f.CricketLedger(f.T4);
    for (const bat of [1, 0, 0, 0, 0, 0]) single.ball({ bat });
    const arrived = c.arrival().l;
    arrived.ball({ bat: 4, boundary: 4 });
    const cards = {
      "over card, chasing": c.overOn(c.chaseOver(), { msg, slateMeta }),
      "over card, batting first": c.overOn(c.firstOver(), { msg, slateMeta }),
      "over card, one run": c.overOn(single, { msg, slateMeta }),
      "batter card": c.batterOn(arrived, { msg, slateMeta }),
      "innings card": c.inningsOn(c.breakLedger(), { msg, slateMeta }),
      "toss card": c.tossOn(new f.CricketLedger(f.T4), { msg, slateMeta }),
    };
    for (const [name, frame] of Object.entries(cards)) {
      for (const phase of ["in", "hold", "out"] as const) out.set(`${name} ${phase}`, draw(tagged({ ...frame, phase })));
    }
    const revised = c.overOn(c.chaseOver(), { msg });
    const revisedDetail = (revised.live.summary as { detail: Record<string, unknown> }).detail;
    for (const source of ["dls", "manual"]) {
      const summary = { ...(revised.live.summary as object), detail: { ...revisedDetail, targetSource: source } };
      const face = { ...revised.faces.cricket!, summary: summary as never };
      out.set(`over card, chasing, ${source} target`, draw({ ...revised, faces: { ...revised.faces, cricket: face } }));
    }
    out.set("over card, long names", draw(tagged(c.overOn(c.chaseOver(), { msg, slateMeta, names: f.STRESS_NAMES, sides: f.STRESS_SIDES }))));

    // T6b slice 2 — the scene cards, each the frame the page builds (the real `sceneFor` + `buildFrame` over a real ledger and
    // the fixture row's own columns), in `locale`'s words: Starting soon with and without a start (and cancelled), the
    // countdown's faces, Result (decided, long names, abandoned / cancelled / held, and a verdict-less "decided"), Stream
    // ended, and Reconnecting on a feed each way. The start label is digits only: the page formats it in the reader's own
    // locale, which this fixture does not run.
    const sc = await import("@/components/overlay/designs/cricket/__tests__/_scene-frames");
    const cd = await import("@/components/overlay/designs/cricket/countdown");
    const cm = await import("@/components/overlay/designs/cricket/countdown-math");
    const start = Date.parse("2026-12-01T19:30:00.000Z");
    const startOpts = { locale, slateMeta, startLabel: "19:30" };
    const startingBase = sc.startingFrame(start, startOpts);
    const scenes = {
      "starting soon, with a start": startingBase,
      "starting soon, no start": sc.startingFrame(null, { locale, slateMeta }),
      "starting soon, cancelled": { ...startingBase, live: { ...startingBase.live, status: "cancelled" } },
      "result": sc.resultFrame({ locale, slateMeta }),
      "result, long names": sc.resultFrame({ locale, slateMeta, names: f.STRESS_NAMES, sides: f.STRESS_SIDES }),
      "result, abandoned": sc.voidFrame("abandoned", { kind: "no_result" }, { locale, slateMeta }),
      "result, cancelled": sc.voidFrame("cancelled", null, { locale, slateMeta }),
      "result, held": sc.voidFrame("needs_decision", null, { locale, slateMeta }),
      "result, no verdict": sc.sceneFrame(sc.inPlay(), "final", { locale, slateMeta, row: { status: "decided", outcome: null } }),
      "stream ended": sc.endedFrame({ locale, slateMeta }),
      "reconnecting, score feed": sc.reconnectingFrame("phone", { locale, slateMeta }),
      "reconnecting, camera feed": sc.reconnectingFrame("compositor", { locale, slateMeta }),
    };
    for (const [name, frame] of Object.entries(scenes)) out.set(`scene: ${name}`, draw(frame));
    for (const [name, state] of [["due", cm.countdownOf(-1)], ["counting", cm.countdownOf(65_500)], ["far", cm.countdownOf(400 * 3600_000)]] as const) {
      out.set(`scene: countdown ${name}`, renderToStaticMarkup(<cd.CountdownFace state={state} msg={msg} />));
    }

    // T6b slice 3 — the sponsor looks, each the airing the REAL planner makes (through the moments' mapper and the core's
    // `onAirOf`), in `locale`'s words: every tier at the minor break, the title banner (its TITLE SPONSOR kicker) at the major
    // one, with and without a logo, in every phase. The sponsor's name and short link are data (the gallery's declared cards).
    const sp = await import("@/components/overlay/designs/cricket/__tests__/_sponsor-frames");
    const { SPONSOR_TIERS } = await import("@/lib/sponsor-tiers");
    const minor = sp.cricketBreakOf("minor");
    const major = sp.cricketBreakOf("major");
    const looks = [
      ...SPONSOR_TIERS.map((tier) => [`${tier}, minor break`, sp.sponsorOn(sp.sponsorLedger(), sp.fullCard(tier), { msg, breakKind: minor })] as const),
      ["title, major break", sp.sponsorOn(sp.sponsorLedger(), sp.fullCard("title"), { msg, breakKind: major })] as const,
      ["title, major break, no logo", sp.sponsorOn(sp.sponsorLedger(), sp.plainCard("title", { name: sp.fullCard("title").name }), { msg, breakKind: major })] as const,
    ];
    for (const [name, frame] of looks) {
      for (const phase of ["in", "hold", "out"] as const) out.set(`sponsor: ${name} ${phase}`, draw({ ...frame, phase }));
    }
    return out;
  }

  it.each(others)("%s: every cricket state draws none (count reported)", async (locale) => {
    const f = await import("@/components/overlay/designs/cricket/__tests__/_cricket-frame");
    const { initialSurname } = await import("@/components/overlay/designs/shared/names");
    const people = [...new Set([...Object.values(f.NAMES), ...Object.values(f.STRESS_NAMES)])];
    // The match tag draws the slate label and both side names UPPER-CASED (T6b slice 1), so each declared name is lifted
    // in both its cases: data the gallery declares is no dictionary value in either.
    const declared = [
      ...people,
      ...people.map((p) => initialSurname(p, false)),
      ...[...f.SIDES, ...f.STRESS_SIDES].map((s) => s.name),
      ...GALLERY_SPONSOR_CARDS.map((c) => c.name),
      GALLERY_SLATE_META.competition,
      GALLERY_SLATE_META.stage,
    ];
    const names = [...declared, ...declared.map((n) => n.toUpperCase())].sort((a, b) => b.length - a.length);
    const forbidden = forbiddenIn(locale, en);
    const longest = Math.max(...[...forbidden].map((run) => run.split(" ").length));
    const states = await cricketStates(locale);
    let texts = 0;
    const hits: string[] = [];
    for (const [state, html] of states) {
      for (const raw of textsOf(html)) {
        let text = raw;
        for (const name of names) text = text.split(name).join(" ");
        const words = wordsOf(text);
        texts++;
        for (let i = 0; i < words.length; i++) {
          for (let j = i + 1; j <= Math.min(words.length, i + longest); j++) {
            const run = words.slice(i, j).join(" ");
            if (forbidden.has(run)) hits.push(`${state}: "${run}" in "${raw.slice(0, 80)}"`);
          }
        }
      }
    }
    const line = `[R62 cricket] ${locale}: states ${states.size}, texts ${texts}, English runs watched ${forbidden.size}, hits ${hits.length}`;
    if (process.env.R62_COUNTS_FILE) appendFileSync(process.env.R62_COUNTS_FILE, `${line}\n`);
    expect(states.size, "anti-vacuity: states rendered").toBeGreaterThan(0);
    expect(texts, "anti-vacuity: texts scanned").toBeGreaterThan(0);
    const unique = [...new Set(hits)];
    expect(unique.length, `${line}\n${unique.slice(0, 40).join("\n")}`).toBe(0);
  });
});
