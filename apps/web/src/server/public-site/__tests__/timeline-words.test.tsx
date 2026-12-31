// What a visitor READS on the public Timeline, for every sport and in every language: words, never the engine's codes.
//
// The lines come from the real builder and are read off the real tab. The values come from the engine's own
// declarations (each module's pad sheet, its method list, its phases) and its golden ledgers, never from a list typed
// here, so a new value cannot ship as a raw code. Each sweep says how many items it looked at; none looked at is a
// failure.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { EngineError, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { registry, resolvePositions, type AnySportModule } from "@seazn/engine/sport";
import { registerBuiltins } from "@seazn/engine/sports";
import { BoardgameMethod } from "@seazn/engine/sports/boardgame";
import { defaultLineupPair, goldenCorpora } from "@seazn/engine/testkit";
import { TimelineTab, localiseParams } from "@/components/public-site/match-centre/timeline-tab";
import { makeDoc } from "@/components/public-site/match-centre/__tests__/fixtures";
import type { LiveFixtureData } from "@/components/public-site/live-score-data";
import type { Dict } from "@/lib/i18n-constants";
import { log } from "@/server/logger";
import type { PersonT, SideT, TimelineLineT } from "../match-centre-schema";
import { TIMELINE_NEUTRAL_KEY, buildTimeline } from "../timeline";

try {
  registerBuiltins(registry);
} catch (err) {
  if (!EngineError.is(err, "MODULE_DUPLICATE")) throw err;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const LOCALES = ["en", "es", "fr", "nl"] as const;
type Locale = (typeof LOCALES)[number];
const DICTS = Object.fromEntries(
  LOCALES.map((l) => [l, JSON.parse(readFileSync(join(HERE, "../../../dictionaries", l, "public.json"), "utf8")) as Dict]),
) as Record<Locale, Dict>;

interface Stream {
  config: string;
  lineups?: LineupPair;
  events: { type: string; payload: unknown; voids?: string }[];
}
interface Corpus {
  key: string;
  configs: Record<string, unknown>;
  streams: Stream[];
}
/** Cricket has a scorecard and a commentary instead of this tab. */
const CORPORA = goldenCorpora()
  .map(({ corpus }) => corpus as Corpus)
  .filter(({ key }) => key !== "cricket");
const moduleFor = (key: string): AnySportModule => registry.latest(key);

const team = (entrantId: string, name: string, short: string): SideT => ({ masked: false, entrantId, name, short, colour: null, badgeUrl: null });
const TEAMS: [SideT, SideT] = [team("H", "Harbour Rovers", "HAR"), team("A", "Avenue Athletic", "AVE")];
const PLAYERS: [SideT, SideT] = [team("H", "Ines Carv", "INE"), team("A", "Mara Lind", "MAR")];
const person = (personId: string, name: string): PersonT => ({ personId, name, masked: false });

const env = (seq: number, type: string, payload: unknown): EventEnvelope => ({
  id: `e-${seq}`,
  fixtureId: "fx-words",
  seq,
  type,
  payload,
  recordedAt: "2026-12-31T12:00:00.000Z",
  recordedBy: null,
});

function linesOf(
  sportKey: string,
  cfg: unknown,
  events: EventEnvelope[],
  over: { lineups?: LineupPair; sides?: [SideT, SideT]; personOf?: (id: string) => PersonT } = {},
): TimelineLineT[] {
  const mod = moduleFor(sportKey);
  return buildTimeline({
    sportKey,
    events,
    module: mod,
    cfg,
    lineups: over.lineups ?? defaultLineupPair(resolvePositions(mod, cfg)),
    sides: over.sides ?? TEAMS,
    personOf: over.personOf ?? ((id) => person(id, `Player ${id}`)),
  }).lines;
}

/** The tab's own rows: what stands in the time column, and the sentence. */
function read(lines: TimelineLineT[], locale: Locale): { marker: string; text: string }[] {
  const html = renderToStaticMarkup(<TimelineTab doc={makeDoc({ timeline: lines })} dict={DICTS[locale]} data={{} as LiveFixtureData} />)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
  const rows = html.split(/data-testid="mc-timeline-line-\d+"/).slice(1);
  expect(rows, "one row a line").toHaveLength(lines.length);
  return rows.map((row) => ({
    marker: /data-testid="mc-marker-\d+"[^>]*>([^<]*)</.exec(row)?.[1] ?? "",
    text: /<span class="min-w-0[^>]*>([^<]*)</.exec(row)![1]!.trim(),
  }));
}

/** Everything that is wrong with a row whatever its sport: a code, an empty place, a sentence that says nothing. */
function faultsOf(row: { marker: string; text: string }, locale: Locale): string[] {
  const { marker, text } = row;
  const neutral = DICTS[locale][TIMELINE_NEUTRAL_KEY];
  return [
    ...(/_/.test(marker) || /_/.test(text) ? ["a code"] : []),
    ...(/[{}]/.test(text) ? ["an open place"] : []),
    ...(/\(\s*\)/.test(text) ? ["empty brackets"] : []),
    ...(/ {2}/.test(text) ? ["two spaces"] : []),
    ...(/(^[—:])|([—:]$)|(: \S+ $)/.test(text) ? ["an empty end"] : []),
    ...(/:\s+(for|por|pour|voor)\b/.test(text) ? ["nobody for nobody"] : []),
    ...(text === "" || text === neutral ? ["says nothing"] : []),
  ];
}

/** Every fault in full: an `expect` of a long list shows only its length. */
function noFaults(faults: Iterable<string>): void {
  const all = [...new Set(faults)];
  if (all.length > 0) throw new Error(`${all.length} faults\n${all.join("\n")}`);
}

/** `at.period` writes `{ at: { period } }`. */
function withValue(payload: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const [head, ...rest] = path.split(".") as [string, ...string[]];
  return rest.length === 0
    ? { ...payload, [head]: value }
    : { ...payload, [head]: withValue((payload[head] as Record<string, unknown> | undefined) ?? {}, rest.join("."), value) };
}

/** Every event a sport's pad can send, with the values it declares for each choice in it. */
function declaredBy(key: string, corpus: Corpus): Map<string, Map<string, Set<string>>> {
  const mod = moduleFor(key);
  const found = new Map<string, Map<string, Set<string>>>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (typeof node !== "object" || node === null) return;
    const action = node as { type?: unknown; fields?: unknown };
    if (typeof action.type === "string" && Array.isArray(action.fields)) {
      const fields = found.get(action.type) ?? new Map<string, Set<string>>();
      for (const field of action.fields as { kind: string; path: string; values?: string[] }[]) {
        if (field.kind !== "enum") continue;
        fields.set(field.path, new Set([...(fields.get(field.path) ?? []), ...(field.values ?? [])]));
      }
      found.set(action.type, fields);
    }
    Object.values(node).forEach(walk);
  };
  for (const raw of Object.values(corpus.configs)) walk(mod.padSpec?.(mod.configSchema.parse(raw))?.panels);
  return found;
}

/** Entries that are no row of their own: the clock of the pad, and a tennis point, which its game's row carries. */
const NO_ROW = new Set(["football.clock", "hockey.clock", "icehockey.clock", "tennis.point"]);
/** Choices the row leaves out on purpose: why a card was given, how a penalty was conceded, and the kinds of a goal
 *  other than an own goal. The row still has to read clean with each of them. */
const LEFT_OUT = new Set([
  "football.card reason",
  "football.sinbin.start reason",
  "football.penalty offence",
  "hockey.suspension.start reason",
  "icehockey.suspension.start reason",
  "hockey.goal kind",
  "icehockey.goal kind",
  "carrom.game.adjust reason",
  // Armageddon alone: it decides whose row it is, not what the row says.
  "boardgame.tiebreak result",
]);
/** The rest of a payload, where a choice cannot stand alone. */
const REST: Record<string, Record<string, unknown>> = {
  "boardgame.tiebreak": { rung: "armageddon", winner: "H", black: "H", result: "black" },
  "boardgame.result": { winner: "H" },
  "carrom.board.summary": { opponentCoinsLeft: 4 },
  "carrom.game.adjust": { delta: -1 },
  "generic.score": { points: 2 },
  "generic.result": { winnerId: "H" },
  "hockey.shootout.attempt": { scored: true },
  "icehockey.shootout.attempt": { scored: true },
  "football.shootout.kick": { scored: true },
  "football.sub": { on: "H-p12", off: "H-p1" },
  "football.period": { phase: "HT" },
  "football.card": { color: "yellow" },
  "football.penalty": { outcome: "saved" },
  "hockey.set_piece": { kind: "pc" },
  "icehockey.set_piece": { kind: "ps" },
  "hockey.suspension.start": { class: "green" },
  "icehockey.suspension.start": { class: "minor" },
  "hockey.period.advance": { to: "Q2" },
  "icehockey.period.advance": { to: "P2" },
  "tennis.set_summary": { home: 6, away: 4 },
  ...Object.fromEntries(["volleyball.set", "badminton.game", "tabletennis.game"].map((unit) => [`${unit}.summary`, { home: 21, away: 12 }])),
};

beforeAll(() => {
  // A made-up single entry stops the replay of the derived rows, which is reported; it is not what is read here.
  vi.spyOn(log, "warn").mockImplementation(() => log);
});

describe("the public Timeline says words, never the engine's codes", () => {
  it("every choice every sport's pad can send, in all four languages", () => {
    const faults: string[] = [];
    const types = new Set<string>();
    let values = 0;
    let rows = 0;

    for (const corpus of CORPORA) {
      const cfg = moduleFor(corpus.key).configSchema.parse(corpus.configs.default ?? Object.values(corpus.configs)[0]);
      const declared = declaredBy(corpus.key, corpus);
      expect(declared.size, `${corpus.key} declares entries`).toBeGreaterThan(0);
      if (corpus.key === "boardgame") {
        declared.set("boardgame.result", new Map([["method", new Set<string>(BoardgameMethod.options)]]));
      }
      for (const [type, fields] of declared) {
        types.add(type);
        const base = { by: "H", person: "H-p1", ...REST[type] };
        const line = (payload: Record<string, unknown>): TimelineLineT[] =>
          linesOf(corpus.key, cfg, [env(0, type, payload)]).filter((l) => l.seq === 0);
        if (NO_ROW.has(type)) {
          if (line(base).length > 0) faults.push(`${type}: a row that says nothing to a reader`);
          continue;
        }
        // The entry with nothing chosen, and with nobody named.
        for (const payload of [base, { ...base, person: undefined }]) {
          const [bare] = line(payload);
          for (const locale of LOCALES) {
            const [row] = read([bare!], locale);
            rows++;
            // A choice that is not made yet leaves its brackets empty; the values below fill them.
            const missing = [...fields.keys()].some((path) => !LEFT_OUT.has(`${type} ${path}`) && !path.startsWith("at.") && !(path in payload));
            if (!missing) for (const fault of faultsOf(row!, locale)) faults.push(`${locale} ${type}: ${fault}: "${row!.text}"`);
          }
        }
        for (const [path, options] of fields) {
          if (path.startsWith("at.")) continue; // the time column, swept below
          const said: Record<Locale, Set<string>> = { en: new Set(), es: new Set(), fr: new Set(), nl: new Set() };
          for (const value of options) {
            values++;
            const [made] = line(withValue(base, path, value));
            for (const locale of LOCALES) {
              const dict = DICTS[locale] as Record<string, unknown>;
              const [row] = read([made!], locale);
              rows++;
              said[locale].add(row!.text);
              for (const fault of faultsOf(row!, locale)) faults.push(`${locale} ${type} ${path}=${value}: ${fault}: "${row!.text}"`);
              // A code that reaches the sentence has to be one of the dictionary's own words there.
              const template = String(dict[made!.text.key]);
              const params = Object.fromEntries(Object.entries(made!.text.params ?? {}).filter(([name]) => template.includes(`{${name}}`)));
              const shown = localiseParams(DICTS[locale], params) ?? {};
              const words = new Set(Object.keys(dict).filter((k) => k.startsWith("term.")).map((k) => dict[k]));
              for (const [name, raw] of Object.entries(params)) {
                if (raw === value && !words.has(shown[name])) faults.push(`${locale} ${type} ${path}=${value}: no word for it: "${row!.text}"`);
              }
            }
          }
          if (LEFT_OUT.has(`${type} ${path}`)) continue;
          for (const locale of LOCALES) {
            if (said[locale].size !== options.size) faults.push(`${locale} ${type} ${path}: ${options.size} values read as ${said[locale].size}: ${[...said[locale]].join(" | ")}`);
          }
        }
      }
    }
    console.info(`[timeline words] ${CORPORA.length} sports, ${types.size} kinds of entry, ${values} values, ${rows} rows read`);
    expect(CORPORA.length).toBeGreaterThanOrEqual(10);
    expect(types.size).toBeGreaterThanOrEqual(40);
    expect(values).toBeGreaterThan(80);
    expect(rows).toBeGreaterThan(values * LOCALES.length);
    noFaults(faults);
  });

  it("every row of every ledger the engine has on record, in all four languages", () => {
    const faults = new Set<string>();
    const seen = new Set<string>();
    const types = new Set<string>();
    const distinct: { sport: string; line: TimelineLineT }[] = [];
    for (const corpus of CORPORA) {
      const mod = moduleFor(corpus.key);
      for (const stream of corpus.streams) {
        const cfg = mod.configSchema.parse(corpus.configs[stream.config]);
        const events = stream.events.map((e, i) => ({ ...env(i, e.type, e.payload), ...(e.voids === undefined ? {} : { voids: e.voids }) }));
        for (const e of events) types.add(e.type);
        for (const line of linesOf(corpus.key, cfg, events, { lineups: stream.lineups })) {
          const id = JSON.stringify([corpus.key, line.marker, line.text]);
          if (seen.has(id)) continue;
          seen.add(id);
          distinct.push({ sport: corpus.key, line });
        }
      }
    }
    for (const locale of LOCALES) {
      read(distinct.map(({ line }) => line), locale).forEach((row, i) => {
        for (const fault of faultsOf(row, locale)) faults.add(`${locale} ${distinct[i]!.sport} ${distinct[i]!.line.text.key}: ${fault}: "${row.marker}" "${row.text}"`);
      });
    }
    console.info(`[timeline words] ${types.size} recorded kinds of entry, ${distinct.length} different rows x ${LOCALES.length} languages`);
    expect(types.size).toBeGreaterThanOrEqual(60);
    expect(distinct.length).toBeGreaterThan(500);
    noFaults(faults);
  });

  it("the time column names a period in short words, in every period every sport can play", () => {
    let checked = 0;
    const faults: string[] = [];
    for (const corpus of CORPORA) {
      const mod = moduleFor(corpus.key);
      // The sports with a match clock. A tennis set is "S2" in every language, on the rows of its games too.
      if (!corpus.streams.some((s) => s.events.some((e) => e.type === `${corpus.key}.goal`)) || mod.playPhases === undefined) continue;
      const cfgs = Object.values(corpus.configs).map((raw) => mod.configSchema.parse(raw));
      const phases = new Set(cfgs.flatMap((cfg) => [...mod.playPhases!(cfg as never)]).filter((phase) => phase !== "pre" && phase !== "SHOOTOUT"));
      // Under the default rules, so that a period they do not play has no minute and shows its name.
      for (const phase of phases) {
        const [goal] = linesOf(corpus.key, cfgs[0], [env(0, `${corpus.key}.goal`, { by: "H", at: { period: phase, elapsed: 65 } })]);
        for (const locale of LOCALES) {
          const { marker } = read([goal!], locale)[0]!;
          checked++;
          const short = (DICTS[locale] as Record<string, string>)[`term.short.${phase}`];
          const words = /^\d+(\+\d+)?'$/.test(marker) || marker === `${short} 1:05`;
          if (!words) faults.push(`${locale} ${corpus.key} ${phase}: "${marker}"`);
        }
      }
    }
    console.info(`[timeline words] ${checked} time columns read`);
    expect(checked).toBeGreaterThanOrEqual(10 * LOCALES.length);
    noFaults(faults);
  });

  it("a match between two people says each name once", () => {
    let named = 0;
    const faults = new Set<string>();
    const names = PLAYERS.map((side) => side.name);
    const personOf = (id: string): PersonT => person(id, id.startsWith("A") ? names[1]! : names[0]!);
    for (const corpus of CORPORA) {
      const mod = moduleFor(corpus.key);
      for (const stream of corpus.streams) {
        const cfg = mod.configSchema.parse(corpus.configs[stream.config]);
        const events = stream.events
          .map((e, i) => env(i, e.type, e.payload))
          .filter(({ payload }) => ["person", "scorer", "taker"].some((field) => typeof (payload as Record<string, unknown> | null)?.[field] === "string"));
        if (events.length === 0) continue;
        const lines = linesOf(corpus.key, cfg, events, { lineups: stream.lineups, sides: PLAYERS, personOf });
        for (const { text } of read(lines, "en")) {
          named++;
          if (names.some((name) => text.includes(`${name} ${name}`))) faults.add(`${corpus.key}: "${text}"`);
        }
      }
    }
    console.info(`[timeline words] ${named} rows with a player read`);
    expect(named).toBeGreaterThan(100);
    noFaults(faults);
  });
});
