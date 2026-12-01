// capture-overlay-title.v1 — the overlay page's whole title channel as one vendored contract (sponsor airtime proof spec
// 2026-11-30 §6.3, §7.3, §13; Stage A web plan Task 4; web plan T1, R61). The drift gate (capture-contract.test.ts) pins the
// file's checksum, its parity with the lib twins and its 30 fixtures; this file holds the file to the SPEC: the word set, the
// cap, the moment-id rule, the timing, what Stage A's page actually writes, that every moment id the server accepts fits the
// channel, the examples, and the prose rules the phone builds on (the phone "assumes nothing beyond the contract").
//
// Every expected value is typed here from the spec's text (or read from a declaration: the engine's `naturalBreaks`, the
// carousel's scenes, overlay-health.ts's constants, the heartbeat's own bound) — never off lib/overlay-title.ts.
//
// What is NOT here: the card words' emitter. Overlay plan T4b writes card-on / card-off; until it lands no page writes one,
// so the card-word rules (the queue, none while stale, the resync on fresh, a repeat card-on) are pinned as the file's
// prose and fixtures only, and the Stage A sequence below claims nothing about them.
//
// Pure — no DB. One "sport" on purpose: the title channel reads no sport; the moment-id sweep reads the whole registry.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { builtinModules } from "@seazn/engine/sports";
import { ALIVE_EVERY_MS, STALE_AFTER_MS, initialHealth, nextHealth, type HealthEvent, type HealthState } from "@/components/overlay/live/overlay-health";
import { SPONSOR_CAROUSEL_SCENES } from "@/components/overlay/overlay-scenes";
import { carouselMomentId } from "@/components/overlay/sponsor-card";
import { sponsorMomentId } from "@/lib/sponsor-moment-id";
import { CaptureOverlayTitle, OVERLAY_TITLE_HOLD_MS, OVERLAY_TITLE_MAX_LENGTH, OVERLAY_TITLE_WORDS } from "@/lib/overlay-title";
import { RelayAiring } from "@/server/api-v1/schemas";
import { AIRING_HOLD_MS, isFrameMomentId } from "@/server/sponsors/airings";

type Json = Record<string, unknown>;

const CONTRACTS = resolve(import.meta.dirname, "../../../../../../docs/contracts");
/** Stage A's only title writer (§6.3: "overlay-health.ts stays the only title writer"), read as SOURCE for the static sweep. */
const OVERLAY_HEALTH_SRC = resolve(import.meta.dirname, "../../../components/overlay/live/overlay-health.ts");
const FILE = "capture-overlay-title.v1.json";
const ID = `https://seazn.club/contracts/${FILE}`;
const file = (): Json => JSON.parse(readFileSync(resolve(CONTRACTS, FILE), "utf8")) as Json;
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(resolve(CONTRACTS, "fixtures", "capture-overlay-title.v1", `${name}.json`), "utf8")) as unknown;

// ---------------------------------------------------------------------------------------------------------------
// The rulebook, typed from the spec's text.
// ---------------------------------------------------------------------------------------------------------------
/** §7.3: "Stage A's ready, alive:<n>, stale and fresh; the new seazn-overlay:card-on:<id> and seazn-overlay:card-off:<id>". */
const SPEC_HEALTH_WORDS = ["ready", "alive", "stale", "fresh"] as const;
const SPEC_WORDS = [...SPEC_HEALTH_WORDS, "card-on", "card-off"] as const;
/** §7.3: "MAX_LENGTH 128". */
const SPEC_CAP = 128;
/** §7.3: "the moment-id encoding [A-Za-z0-9:._-]{1,80}"; §6.3: "moment ids are at most 80, RelayAiring". */
const SPEC_MOMENT_ID = "[A-Za-z0-9:._-]{1,80}";
const SPEC_MOMENT_ID_MAX = 80;
/** Each word's pattern: Stage A's exact strings (overlay-health.ts's header, `:4-8`), `alive:` + any digit run with no leading
 *  zero (phone plan Task 2, root `96ed63fe24`: "alive:<n> accepts any digit run matching [1-9][0-9]*"), the card words + the id. */
const SPEC_PATTERNS: Record<(typeof SPEC_WORDS)[number], string> = {
  ready: "^seazn-overlay:ready$",
  alive: "^seazn-overlay:alive:[1-9][0-9]*$",
  stale: "^seazn-overlay:stale$",
  fresh: "^seazn-overlay:fresh$",
  "card-on": `^seazn-overlay:card-on:${SPEC_MOMENT_ID}$`,
  "card-off": `^seazn-overlay:card-off:${SPEC_MOMENT_ID}$`,
};
/** Stage A (overlay-health.ts, unchanged: "STALE_AFTER_MS 20 s, ALIVE_EVERY_MS 10 s do not move", §6.3) and D1's hold. */
const SPEC_TIMING = { titleHoldMs: 250, staleAfterMs: 20_000, aliveEveryMs: 10_000 };

const DECLARED_KINDS = [...new Set(builtinModules.flatMap((m) => (m.naturalBreaks?.kinds ?? []).map((k) => k.kind)))];
/** The heartbeat's own bound on a moment id (RelayAiring, the start item's), read off its declaration. */
const WIRE_MOMENT_ID_MAX = (RelayAiring.options.find((o) => o.shape.kind.value === "start")!.shape.momentId).maxLength;

function validator(): { admits: (pointer: string, value: unknown) => boolean; ajv: Ajv2020 } {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  ajv.addSchema(file());
  return {
    ajv,
    admits: (pointer, value) => {
      const validate = ajv.getSchema(`${ID}${pointer}`);
      expect(validate, `${FILE}${pointer}: ajv resolves the shape`).toBeDefined();
      return validate!(value) as boolean;
    },
  };
}
const branches = (): Json[] => {
  const anyOf = file().anyOf as Json[];
  expect(Array.isArray(anyOf), "the root is an anyOf").toBe(true);
  return anyOf;
};
/** The words a title matches, by the FILE's own branch patterns (exactly one for a contract word). */
const wordsOf = (title: string): string[] =>
  branches().filter((b) => new RegExp(b.pattern as string).test(title) && title.length <= (b.maxLength as number)).map((b) => b.title as string);

describe("capture-overlay-title.v1: the title channel, held to the spec", () => {
  it("the word set is exactly Stage A's four plus card-on and card-off (the branch titles), each branch the spec's pattern", () => {
    const bs = branches();
    expect(bs.map((b) => b.title as string).sort()).toEqual([...SPEC_WORDS].sort());
    expect(new Set(bs.map((b) => b.title)).size, "one branch per word").toBe(bs.length);
    let checked = 0;
    for (const b of bs) {
      const word = b.title as (typeof SPEC_WORDS)[number];
      expect({ type: b.type, pattern: b.pattern }, word).toEqual({ type: "string", pattern: SPEC_PATTERNS[word] });
      checked++;
    }
    expect(checked).toBe(SPEC_WORDS.length);
    expect(checked).toBe(6);
    // The twin's own word list (what T4b and the phone import) is the spec's, in Stage A's order then the card words.
    expect([...OVERLAY_TITLE_WORDS]).toEqual([...SPEC_WORDS]);
  });

  it("every branch caps at 128: the 128-character fixture is admitted and the 129 refused (file under ajv and twin)", () => {
    let capped = 0;
    for (const b of branches()) {
      expect(b.maxLength, `${b.title as string}: maxLength`).toBe(SPEC_CAP);
      capped++;
    }
    expect(capped).toBe(6);
    expect(OVERLAY_TITLE_MAX_LENGTH).toBe(SPEC_CAP);
    const { admits } = validator();
    const atCap = fixture("valid-alive-at-cap") as string, overCap = fixture("invalid-over-cap") as string;
    expect(atCap, "premise: the cap's witness is exactly 128").toHaveLength(SPEC_CAP);
    expect(overCap, "premise: one past the cap").toHaveLength(SPEC_CAP + 1);
    // Both are digit runs `alive:` admits by pattern: only the cap tells them apart.
    for (const t of [atCap, overCap]) expect(new RegExp(SPEC_PATTERNS.alive).test(t), `premise: ${t.length} matches alive's pattern`).toBe(true);
    expect(admits("", atCap), "file: 128 admitted").toBe(true);
    expect(CaptureOverlayTitle.safeParse(atCap).success, "twin: 128 admitted").toBe(true);
    expect(admits("", overCap), "file: 129 refused").toBe(false);
    expect(CaptureOverlayTitle.safeParse(overCap).success, "twin: 129 refused").toBe(false);
  });

  it("alive:<n> is any digit run [1-9][0-9]*: a count past 2^53 is still alive; alive:0 and a leading zero are not", () => {
    const { admits } = validator();
    const cases: [string, boolean][] = [
      [fixture("valid-alive-1") as string, true],
      [fixture("valid-alive-large") as string, true],
      [fixture("valid-alive-at-cap") as string, true],
      ["seazn-overlay:alive:90071992547409910", true],
      [fixture("invalid-alive-zero") as string, false],
      ["seazn-overlay:alive:01", false],
      [fixture("invalid-alive-x") as string, false],
      ["seazn-overlay:alive:", false],
      ["seazn-overlay:alive:-1", false],
      ["seazn-overlay:alive:1e+21", false],
    ];
    let checked = 0;
    for (const [title, ok] of cases) {
      expect(admits("", title), `file: ${title}`).toBe(ok);
      expect(CaptureOverlayTitle.safeParse(title).success, `twin: ${title}`).toBe(ok);
      checked++;
    }
    expect(checked).toBe(cases.length);
    expect(fixture("valid-alive-large")).toBe("seazn-overlay:alive:9007199254740991");
  });

  it("the moment id rule is [A-Za-z0-9:._-]{1,80}: $defs.momentId's pattern, the card words' tail, and the heartbeat's own bound", () => {
    const defs = file().$defs as Record<string, Json>;
    expect({ type: defs.momentId!.type, pattern: defs.momentId!.pattern }).toEqual({ type: "string", pattern: `^${SPEC_MOMENT_ID}$` });
    expect(WIRE_MOMENT_ID_MAX, "premise: the beat carries at most 80").toBe(SPEC_MOMENT_ID_MAX);
    const { admits } = validator();
    const cases: [string, boolean][] = [
      ["a".repeat(80), true], ["a".repeat(81), false], ["", false], ["a b", false], ["a/b", false], ["é", false], ["CARD-ON:x", true],
      ["43:sponsor.over_end", true], ["scene:starting:179606160", true], ["a\u0000b", false], ["a\nb", false],
    ];
    let checked = 0;
    for (const [id, ok] of cases) {
      expect(admits("#/$defs/momentId", id), `momentId ${JSON.stringify(id)}`).toBe(ok);
      for (const word of ["card-on", "card-off"]) {
        expect(admits("", `seazn-overlay:${word}:${id}`), `${word}:${JSON.stringify(id)}`).toBe(ok);
      }
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  it("timing: titleHoldMs 250, staleAfterMs 20000, aliveEveryMs 10000 — and Stage A's own constants are the file's", () => {
    const timing = (file().$defs as Record<string, Json>).timing!;
    const props = timing.properties as Record<string, Json>;
    expect(Object.keys(props).sort()).toEqual(Object.keys(SPEC_TIMING).sort());
    expect([...(timing.required as string[])].sort()).toEqual(Object.keys(SPEC_TIMING).sort());
    expect(timing.additionalProperties).toBe(false);
    let checked = 0;
    for (const [k, v] of Object.entries(SPEC_TIMING)) {
      expect(props[k]!.const, k).toBe(v);
      checked++;
    }
    expect(checked).toBe(3);
    // overlay-health.ts stays the only writer of Stage A's words and keeps its numbers (§6.3): the file states them.
    expect(STALE_AFTER_MS).toBe(props.staleAfterMs!.const);
    expect(ALIVE_EVERY_MS).toBe(props.aliveEveryMs!.const);
    expect(OVERLAY_TITLE_HOLD_MS).toBe(props.titleHoldMs!.const);
    // D1: a word holds far below a card's shortest hold (read off the airing writer's declaration, so a shorter hold — overlay
    // T4's chip, plan D10 — moves this bound with it) and above one 60 Hz frame.
    const holds = Object.values(AIRING_HOLD_MS);
    expect(holds.length, "premise: the writer declares holds").toBeGreaterThan(0);
    expect(props.titleHoldMs!.const as number).toBeGreaterThan(1000 / 60);
    expect(props.titleHoldMs!.const as number).toBeLessThan(Math.min(...holds));
  });

  it("Stage A's page writes only contract words: ready, alive, stale and fresh, through drawn → beats → silence → fresh → stale", () => {
    const { admits } = validator();
    const T = ALIVE_EVERY_MS;
    const events: HealthEvent[] = [
      { kind: "drawn" },
      { kind: "tick", nowMs: T }, { kind: "message" }, { kind: "tick", nowMs: 2 * T }, { kind: "message" }, { kind: "tick", nowMs: 3 * T },
      { kind: "silence" },
      { kind: "drawn" },
      { kind: "message" }, { kind: "tick", nowMs: 4 * T },
      // Nothing heard past STALE_AFTER_MS: the tick itself writes stale.
      { kind: "tick", nowMs: 4 * T + STALE_AFTER_MS },
      // Stale again: a rejoin and the next draw write fresh.
      { kind: "rejoined" }, { kind: "drawn" },
    ];
    let s: HealthState = initialHealth(0);
    const titles: string[] = [];
    for (const e of events) {
      const out = nextHealth(s, e);
      s = out.state;
      if (out.title !== null) titles.push(out.title);
    }
    expect(titles.length, "the page wrote titles").toBeGreaterThan(0);
    const words = new Set<string>();
    let checked = 0;
    for (const t of titles) {
      expect(admits("", t), `the file admits ${t}`).toBe(true);
      const matched = wordsOf(t);
      expect(matched, `${t} is exactly one word`).toHaveLength(1);
      words.add(matched[0]!);
      checked++;
    }
    expect(checked).toBe(titles.length);
    expect([...words].sort()).toEqual([...SPEC_HEALTH_WORDS].sort());
    expect(words.size).toBe(4);
    // The sequence the header promises, in order (an emission that drops a step is no witness).
    expect(titles).toEqual([
      "seazn-overlay:ready", "seazn-overlay:alive:1", "seazn-overlay:alive:2", "seazn-overlay:alive:3", "seazn-overlay:stale",
      "seazn-overlay:fresh", "seazn-overlay:alive:4", "seazn-overlay:stale", "seazn-overlay:fresh",
    ]);
  });

  it("every title literal in Stage A's writer is a contract word: overlay-health.ts's source, all four, counted (paths the sequence never reaches included)", () => {
    const { admits } = validator();
    // Comments removed (its header lists the words without quotes, as `<n>` placeholders): only code literals count.
    const code = readFileSync(OVERLAY_HEALTH_SRC, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
    const literals = [...code.matchAll(/(["'`])(seazn-overlay:[^"'`]*)\1/g)].map((m) => m[2]!);
    const words = new Set<string>();
    let checked = 0;
    for (const literal of literals) {
      // A template's `${…}` is the count: substitute the first count the page writes.
      const title = literal.replace(/\$\{[^}]*\}/g, "1");
      expect(admits("", title), `the file admits ${literal} (as ${title})`).toBe(true);
      const matched = wordsOf(title);
      expect(matched, `${literal} is exactly one word`).toHaveLength(1);
      words.add(matched[0]!);
      checked++;
    }
    expect(checked, "title literals in overlay-health.ts").toBe(4);
    expect([...words].sort()).toEqual([...SPEC_HEALTH_WORDS].sort());
    // The prefix appears nowhere else in its code (a title built some other way would escape the literal scan).
    expect(code.split("seazn-overlay:").length - 1, "every prefix occurrence is one of the four literals").toBe(4);
  });

  it("the page's largest count is still a contract word: alive at Number.MAX_SAFE_INTEGER is admitted and under the cap", () => {
    const { admits } = validator();
    const s: HealthState = { phase: "ready", alive: Number.MAX_SAFE_INTEGER - 1, lastHeardMs: 0, heardPending: true, aliveAtMs: 0 };
    const out = nextHealth(s, { kind: "tick", nowMs: ALIVE_EVERY_MS });
    expect(out.title).toBe("seazn-overlay:alive:9007199254740991");
    expect(out.title, "the valid-alive-large fixture is the page's own largest word").toBe(fixture("valid-alive-large"));
    expect(admits("", out.title), "file").toBe(true);
    expect(out.title!.length).toBeLessThanOrEqual(SPEC_CAP);
  });

  it("every moment id the server accepts fits the channel, at its real maximum length (int4's top seq; the year-9999 bucket)", () => {
    const { admits } = validator();
    const ids: string[] = [
      ...DECLARED_KINDS.map((kind) => sponsorMomentId(2_147_483_647, kind)),
      ...SPONSOR_CAROUSEL_SCENES.map((scene) => carouselMomentId(scene, Date.UTC(9999, 11, 31))),
    ];
    let checked = 0;
    for (const id of ids) {
      expect(isFrameMomentId(id), `the server accepts ${id}`).toBe(true);
      expect(admits("#/$defs/momentId", id), `$defs.momentId admits ${id}`).toBe(true);
      for (const word of ["card-on", "card-off"]) {
        const title = `seazn-overlay:${word}:${id}`;
        expect(title.length, title).toBeLessThanOrEqual(SPEC_CAP);
        expect(admits("", title), title).toBe(true);
        expect(wordsOf(title), title).toEqual([word]);
      }
      checked++;
    }
    expect(DECLARED_KINDS.length, "premise: the engine declares break kinds").toBeGreaterThan(0);
    expect(SPONSOR_CAROUSEL_SCENES.length, "premise: the carousel airs in some scene").toBeGreaterThan(0);
    expect(checked).toBeGreaterThan(0);
    expect(checked).toBe(DECLARED_KINDS.length + SPONSOR_CAROUSEL_SCENES.length);
    // Whatever the server accepts is within the beat's bound, and the longest card word that bound allows still fits.
    expect(`seazn-overlay:card-off:${"9".repeat(WIRE_MOMENT_ID_MAX!)}`.length).toBeLessThanOrEqual(SPEC_CAP);
  });

  it("each branch's examples are admitted by that branch and no other; a card word's example names an id the server accepts", () => {
    const { ajv } = validator();
    const bs = branches();
    const compiled = bs.map((b) => ({ word: b.title as string, admits: ajv.compile(b) }));
    let checked = 0, cardIds = 0;
    for (const b of bs) {
      const examples = b.examples as string[];
      expect(examples.length, `${b.title as string} carries examples`).toBeGreaterThan(0);
      for (const ex of examples) {
        const by = compiled.filter((c) => c.admits(ex) as boolean).map((c) => c.word);
        expect(by, ex).toEqual([b.title]);
        const card = /^seazn-overlay:card-(?:on|off):(.*)$/.exec(ex);
        if (card) {
          expect(isFrameMomentId(card[1]!), `${ex}: a real airing id`).toBe(true);
          cardIds++;
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(6);
    expect(checked).toBe(bs.reduce((n, b) => n + (b.examples as string[]).length, 0));
    // Both card words show both id shapes (a break card's and a carousel showing's).
    expect(cardIds).toBe(4);
  });

  it("the prose carries Stage A's words, the card words, the queue, stale, idempotence, ended-while-stale and wait-bound rules", () => {
    const prose = file().description as string;
    // §6.3 / §7.3, each rule once, in the words the phone reads. Stage A's when-each-is-written (overlay-health.ts:4-8).
    const PINS: string[] = [
      ...SPEC_WORDS.map((w) => `seazn-overlay:${w}`),
      "when the first score is drawn", "one more every timing.aliveEveryMs while the page is healthy",
      "when nothing is heard for timing.staleAfterMs", "at the next draw after stale",
      "any digit run matching [1-9][0-9]*",
      // The card words, and nothing else in the title.
      "Nothing else enters the title: no card name, no sponsor, no URL",
      "[A-Za-z0-9:._-], 1 to 80 characters", "A title is at most 128 characters",
      "the branch's title is the word and its maxLength the cap",
      // The queue (I3).
      "Health words go first and keep their own order",
      "At most one card word is pending: a newer card word replaces an unsent one",
      "drained on a timer that holds each written word for timing.titleHoldMs",
      "never on requestAnimationFrame and never on the 1 s health tick",
      // m6: the wait bound, both directions.
      "A health word never waits behind a pending card word, and at most one titleHoldMs behind a card word already written",
      // I4: card words are not health; none while stale; the resync on fresh.
      "Card words are not health", "makes no stale page fresh",
      "While the page's own health is stale it writes no card word",
      "On fresh, the page writes a card-off for each card that was on before stale and ended while stale, then the card-on of the card then on air, if any",
      // Review m1: the resync words share the one coalescing queue, behind the health word.
      "These resync words go through the same queue as every card word, behind the fresh health word",
      "one queue keeps the order and the drain rule",
      "a resync card-off still unsent when the resync card-on is queued is replaced by it, which costs nothing",
      // A repeat card-on (overlay team, after bf2c7b9b).
      "A repeat card-on for the same (session, momentId) is the same airing",
      "no second row", "started_at unchanged", "no second capture", "no restarted times",
      // A card that ended while stale. Review m2: hold_ms is the SERVER's crediting rule; the phone has its own end.
      "on the server (its crediting rule; the phone has no hold_ms), its credit ends at its explicit end",
      "else at started_at + hold_ms",
      "on the phone, it ends at its card-off on fresh, else at the next card-on or the phone's own cap",
      // m12: phones in the field.
      "reads one as no signal",
    ];
    let checked = 0;
    for (const pin of PINS) {
      expect(prose, pin).toContain(pin);
      checked++;
    }
    expect(checked).toBe(PINS.length);
    expect(checked).toBeGreaterThan(20);
  });
});
