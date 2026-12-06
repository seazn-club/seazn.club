// W7a app PR B Task 2 fix round 1 (review I-2): the pad's ribbon names the score Time was called at - "Time called at {home}–{away}" -
// read from the pad's own fold (`foldClientFacts`, the module-client ledger) through the pad's detail channel (`timeCallDetailResolver`,
// the resolver pad-host hands the top ribbon and the Activity panel). The score is the engine's (`facts.timeCall`); each locale's
// sentence is typed here by hand, the copy the reader must see.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope } from "@seazn/engine/testkit";
import { foldClientFacts, resolveModuleClient } from "../../module-client";
import type { ActivityEvent } from "../activity";
import { buildTopRibbon } from "../pad-host";
import { timeCallDetailResolver, type MsgFn } from "../ribbon";

const DICTS: Record<Locale, Dict> = { en, es, fr, nl } as Record<Locale, Dict>;
const msgIn = (locale: Locale): MsgFn => ((key: MessageKey, vars?: Record<string, string | number>) => t(DICTS[locale], key, vars)) as MsgFn;

const SAYS: Record<Locale, { at: string; bare: string }> = {
  en: { at: "Time called at 15–12", bare: "Time called" },
  es: { at: "Final por tiempo con 15–12", bare: "Final por tiempo" },
  fr: { at: "Fin du temps à 15–12", bare: "Fin du temps" },
  nl: { at: "Tijd afgeroepen bij 15–12", bare: "Tijd afgeroepen" },
};

const version = builtinModules.find((m) => m.key === "badminton")!.version;
const badminton = resolveModuleClient("badminton", version);
const cfg = { ...(badminton.configSchema.parse(badminton.variants.bwf) as object), timed: true };
const lineups = defaultLineupPair(badminton.positions);

/** Start, rallies to 15–12, the Time; `voided` adds a void of the Time. */
function ledger(voided: boolean): EventEnvelope[] {
  const events: EventEnvelope[] = [makeEnvelope(1, { type: "core.start", payload: {} })];
  const winners = [...Array.from({ length: 12 }, () => ["H", "A"]).flat(), "H", "H", "H"];
  for (const wonBy of winners) events.push(makeEnvelope(events.length + 1, { type: "badminton.rally", payload: { wonBy } }));
  const time = makeEnvelope(events.length + 1, { type: "core.time_called", payload: {} });
  events.push(time);
  if (voided) events.push(makeEnvelope(events.length + 1, { type: "core.void", payload: {} }, time.id));
  return events;
}

const activityOf = (events: readonly EventEnvelope[]): ActivityEvent[] => {
  const voidedIds = new Set(events.flatMap((e) => (e.voids ? [e.voids] : [])));
  return events.map((e) => ({ id: e.id, seq: e.seq, type: e.type, payload: e.payload, voids: e.voids ?? null, voided: voidedIds.has(e.id), ownedByMe: true }));
};

describe("X-AM-11 the pad's ribbon names the score Time was called at", () => {
  it("X-AM-11 on the module-client ledger the Time stands at 15–12, and the top ribbon reads it in every locale", () => {
    const events = ledger(false);
    const facts = foldClientFacts(badminton, cfg, lineups, events);
    expect(facts.timeCall).toMatchObject({ home: 15, away: 12 });
    const resolve = timeCallDetailResolver(undefined, facts.timeCall);
    let read = 0;
    for (const locale of LOCALES) {
      expect(buildTopRibbon(activityOf(events), (id) => id, msgIn(locale), resolve)?.text, locale).toBe(SAYS[locale].at);
      read++;
    }
    expect(read).toBe(4);
  });

  it("X-AM-11 with no Time standing the line is the bare one, and every other row keeps the skin's own detail", () => {
    const events = ledger(false);
    // Every row but the Time's goes to the skin's own resolver, untouched.
    const skin = (type: string) => (type === "badminton.rally" ? "skin detail" : undefined);
    const resolve = timeCallDetailResolver(skin, { home: 15, away: 12 });
    expect(resolve!("badminton.rally", {})).toBe("skin detail");
    expect(resolve!("core.time_called", {})).toBe("15–12");
    expect(timeCallDetailResolver(undefined, null)).toBeUndefined();
    expect(timeCallDetailResolver(skin, null)).toBe(skin);
    // No Time in the fold (voided): the Time's row reads bare.
    const voided = ledger(true);
    const facts = foldClientFacts(badminton, cfg, lineups, voided);
    expect(facts.timeCall).toBeNull();
    const bare = buildTopRibbon(activityOf(events), (id) => id, msgIn("en"), timeCallDetailResolver(undefined, facts.timeCall));
    expect(bare?.text).toBe(SAYS.en.bare);
    for (const locale of LOCALES) {
      expect(buildTopRibbon(activityOf(events), (id) => id, msgIn(locale), undefined)?.text, locale).toBe(SAYS[locale].bare);
    }
  });

  it("X-AM-11 pad-host hands the Time's resolver, over the pad's own fold, to the top ribbon and to the Activity panel", () => {
    // A render of pad-host needs the whole pad; its wiring is three lines, pinned here as written.
    const src = readFileSync(join(process.cwd(), "src/components/v2/scorepad/v3/pad-host.tsx"), "utf8");
    expect(src).toContain("const activeTimeCall = pipeline.facts.timeCall;");
    expect(src).toContain("() => timeCallDetailResolver(skinResolveDetail, activeTimeCall),");
    expect(src).toMatch(/const ribbon = buildTopRibbon\(activityEvents, \(id\) => personNames\[id\] \?\? id, t, resolveDetail\);/);
    expect(src).toContain("resolveDetail={resolveDetail}");
  });
});
