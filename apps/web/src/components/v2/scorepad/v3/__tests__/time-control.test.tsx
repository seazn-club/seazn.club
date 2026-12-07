// W7a app PR B Task 10 (RB7-T2, T5, T6, S1, R4; R24 pick 2 "A", owner 332): "Call time" on every scorer door.
//
// The control is offered iff the ENGINE admits a Time for the cfg the fixture folds under (`timeCallAdmitted(module, cfg)`) on an
// americano/mexicano stage, with the match in play. The round length (`roundMinutes`, the page's `americanoTiming`) only LABELS it: every
// cell below hands the door the opposite of what it should show (12 minutes where no Time is offered, none where it is), so a control gated
// on the minutes reds every cell. Expected values come from the engine's own predicate and fold, and each locale's sentence from the
// dictionary the screen reads - never from the code under test.
//
// Rendered through the real doors: the organiser's console (`FixtureConsole`, Match actions panel) and the device link (`DeviceScorePad`),
// with `renderToStaticMarkup`, and the hook harness for the confirm's clicks.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { foldMatch, foldMatchWithStoppage, outcomeOf, timeCallAdmitted, type EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair, makeEnvelope, onePlayEvent } from "@seazn/engine/testkit";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { DeviceScorePad, type PadEventIn } from "@/components/v2/device-score-pad";
import { FixtureConsole, type EventIn, type SideInfo, type SportInfo } from "@/components/v2/fixture-console";
import { TimeCallControl } from "@/components/v2/time-call-control";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { foldedFactsOf } from "@/lib/folded-facts";
import { LOCALES, type Dict, type Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { scoringErrorText } from "@/lib/scoring-vocab";
import { TIME_CALLED_NOT_OFFERED } from "@/lib/time-called-policy";
import { refusalText } from "../../refusal-copy";

const api = vi.hoisted(() => ({ posts: [] as { url: string; json: unknown }[] }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/div/f/1",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
      if (options?.method === "POST") api.posts.push({ url, json: options.json });
      if (url.includes("/events")) return [];
      return { status: "in_play", last_seq: 0, summary: null, state: null, outcome: null };
    }),
  };
});

const DICTS: Record<Locale, Dict> = { en, es, fr, nl } as Record<Locale, Dict>;
const UI = en as Record<string, string>;
const say = (key: string, vars?: Record<string, string | number>) => t(en as Dict, key as MessageKey, vars);

/** The five sports with an americano points unit (`module.americano`), each in a variant whose result is a score. */
const SPORTS = [
  { key: "carrom", variant: "icf" },
  { key: "generic", variant: "score" },
  { key: "badminton", variant: "bwf" },
  { key: "tabletennis", variant: "bo5" },
  { key: "tennis", variant: "tour" },
] as const;

const HOME: SideInfo = { id: "e-home", name: "Ana and Dev", kind: "team", members: [], lineup: [] } as SideInfo;
const AWAY: SideInfo = { id: "e-away", name: "Bo and Cy", kind: "team", members: [], lineup: [] } as SideInfo;

function sportOf(key: string) {
  const mod = builtinModules.find((m) => m.key === key)!;
  return mod;
}
function sportInfo(key: string): SportInfo {
  return { key, config: {}, scorerLabel: "Scorer", positionGroups: [], roles: [], lineupSize: 0, benchMax: 0 };
}
const rowsOf = (ledger: readonly EventEnvelope[]): EventIn[] =>
  ledger.map((e) => ({ id: e.id, seq: e.seq, type: e.type, payload: e.payload, recorded_at: "2026-12-07T10:00:00Z", voids_event_id: e.voids ?? null }));

/** Start plus one of the sport's own play events (its generator's, never a typed one): a match in play with a score to read. */
function inPlay(key: string, cfg: unknown) {
  const mod = sportOf(key);
  const lineups = defaultLineupPair(mod.positions);
  const start = makeEnvelope(1, { type: "core.start", payload: {} });
  const play = onePlayEvent(mod, cfg, lineups, [start]);
  const ledger = play === null ? [start] : [start, play];
  return { mod, lineups, ledger, state: foldMatch(mod, cfg as never, lineups, ledger) };
}

function consoleHtml(key: string, cfg: unknown, stageKind: string, roundMinutes: number | null, ledger: readonly EventEnvelope[], state: unknown, outcome: unknown = null) {
  const mod = sportOf(key);
  return renderToStaticMarkup(
    <FixtureConsole
      fixture={{ id: "f1", status: "in_play", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 } as never}
      sport={sportInfo(key)}
      home={HOME}
      away={AWAY}
      initialState={{ status: outcome === null ? "in_play" : "decided", last_seq: ledger.length, summary: null, state, outcome } as never}
      initialEvents={rowsOf(ledger)}
      canEdit
      canOrganise
      stageKind={stageKind}
      roundMinutes={roundMinutes}
      viewerPlan="community"
      initialPanel="actions"
      scorePadV2={{
        moduleVersion: mod.version,
        resolvedConfig: cfg,
        initialEvents: ledger,
        entitlements: {},
        stageKind,
        identity: { recordedBy: "user-1", deviceLinkId: null },
      } as never}
    />,
  );
}

function deviceHtml(key: string, cfg: unknown, stageKind: string, roundMinutes: number | null, ledger: readonly EventEnvelope[], state: unknown, outcome: unknown = null) {
  const mod = sportOf(key);
  const rows: PadEventIn[] = rowsOf(ledger).map((r) => ({ ...r, device_link_id: "link-1", recorded_by: null }));
  return renderToStaticMarkup(
    <DeviceScorePad
      token="dl_test"
      deviceLinkId="link-1"
      fixture={{ id: "f1", round_no: 1, venue: null, court_label: "Court 1", competition_name: "Americano night", division_name: "Open" }}
      sport={sportInfo(key)}
      home={HOME}
      away={AWAY}
      initialState={{ status: outcome === null ? "in_play" : "decided", last_seq: ledger.length, summary: null, state, outcome } as never}
      initialEvents={rows}
      roundMinutes={roundMinutes}
      scorePadV2={{
        moduleVersion: mod.version,
        resolvedConfig: cfg,
        initialEvents: ledger,
        entitlements: {},
        stageKind,
        identity: { recordedBy: null, deviceLinkId: "link-1" },
      } as never}
    />,
  );
}

const CALL = 'data-testid="pad-time-call"';

beforeEach(() => {
  api.posts.length = 0;
});

describe("RB7-T5 the control follows the engine's predicate, never the round length", () => {
  /** game out (an americano stage, the cfg as the variant reads), timed (the same with `timed`), league (timed, but not an americano). */
  const CELLS = ["game out", "timed", "league"] as const;

  it("RB7-T5: 15 cells = 5 sports × {game out, timed, league}, from the engine predicate", () => {
    let checked = 0;
    let offered = 0;
    for (const s of SPORTS) {
      const mod = sportOf(s.key);
      const base = mod.configSchema.parse((mod.variants as Record<string, unknown>)[s.variant]) as Record<string, unknown>;
      for (const cell of CELLS) {
        const cfg = cell === "game out" ? base : { ...base, timed: true };
        const stageKind = cell === "league" ? "league" : "americano";
        const expected = stageKind === "americano" && timeCallAdmitted(mod as never, cfg as never);
        const { ledger, state } = inPlay(s.key, cfg);
        // The opposite of what the cell should show: a gate on the minutes reds here.
        const html = consoleHtml(s.key, cfg, stageKind, expected ? null : 12, ledger, state);
        expect(html.includes(CALL), `${s.key} ${cell}: offered=${expected}`).toBe(expected);
        checked++;
        if (expected) offered++;
      }
    }
    expect(checked).toBe(15);
    // Each sport's timed cell is offered and no other: the sweep is not vacuous in either direction.
    expect(offered).toBe(5);
  });

  it("RB7-S1 RB7-T5: device-link offers Time", () => {
    let checked = 0;
    for (const s of SPORTS) {
      const mod = sportOf(s.key);
      const base = mod.configSchema.parse((mod.variants as Record<string, unknown>)[s.variant]) as Record<string, unknown>;
      const timed = { ...base, timed: true };
      expect(timeCallAdmitted(mod as never, timed as never), `${s.key}: premise, the engine admits a Time`).toBe(true);
      const { ledger, state } = inPlay(s.key, timed);
      expect(deviceHtml(s.key, timed, "americano", null, ledger, state), `${s.key} americano timed`).toContain(CALL);
      expect(deviceHtml(s.key, timed, "league", 12, ledger, state), `${s.key} league`).not.toContain(CALL);
      const plain = inPlay(s.key, base);
      expect(deviceHtml(s.key, base, "americano", 12, plain.ledger, plain.state), `${s.key} game out`).not.toContain(CALL);
      checked++;
    }
    expect(checked).toBe(5);
  });
});

describe("RB7-T2 the confirm names the score the Time will stand at", () => {
  const badminton = sportOf("badminton");
  const cfg = { ...(badminton.configSchema.parse(badminton.variants.bwf) as object), timed: true };
  const lineups = defaultLineupPair(badminton.positions);
  /** Start, then rallies (home "H", away "A"). */
  const ledgerOf = (winners: readonly string[]): EventEnvelope[] => {
    const out: EventEnvelope[] = [makeEnvelope(1, { type: "core.start", payload: {} })];
    for (const wonBy of winners) out.push(makeEnvelope(out.length + 1, { type: "badminton.rally", payload: { wonBy } }));
    return out;
  };

  it("RB7-T2: confirm names the score", async () => {
    // 15–15 then two more home rallies: 17–15 (the engine's own points reader says so).
    const winners = [...Array.from({ length: 15 }, () => ["H", "A"]).flat(), "H", "H"];
    const ledger = ledgerOf(winners);
    const state = foldMatch(badminton, cfg as never, lineups, ledger);
    const points = badminton.americano!.pointsWon(state as never);
    expect(points, "premise: the engine reads 17–15").toEqual({ home: 17, away: 15 });

    const console = renderIsland(FixtureConsole as never, {
      fixture: { id: "f1", status: "in_play", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
      sport: sportInfo("badminton"),
      home: HOME,
      away: AWAY,
      initialState: { status: "in_play", last_seq: ledger.length, summary: null, state, outcome: null },
      initialEvents: rowsOf(ledger),
      canEdit: true,
      canOrganise: true,
      stageKind: "americano",
      roundMinutes: 15,
      viewerPlan: "community",
      initialPanel: "actions",
      scorePadV2: {
        moduleVersion: badminton.version,
        resolvedConfig: cfg,
        initialEvents: ledger,
        entitlements: {},
        stageKind: "americano",
        identity: { recordedBy: "user-1", deviceLinkId: null },
      },
    } as never);
    const el = console.tree().find((e: ReactElement) => e.type === TimeCallControl);
    expect(el, "the console's Match actions panel holds the Call time row").toBeDefined();

    const onCall = vi.fn(async () => true);
    const control = renderIsland(TimeCallControl as never, { ...propsOf(el!), onCall } as never);
    const byTestid = (id: string) => control.tree().find((e: ReactElement) => propsOf(e)["data-testid"] === id);
    expect(byTestid("pad-time-confirm"), "no confirm before the press").toBeUndefined();
    (propsOf(byTestid("pad-time-call")!).onClick as () => void)();
    const panel = byTestid("pad-time-confirm-panel");
    expect(panel, "the press opens the inline confirm").toBeDefined();
    expect(textOf(panel!)).toContain(say("pad.timeCall.confirmTitle", { score: "17–15" }));
    expect(textOf(panel!)).toContain(say("pad.timeCall.confirmWin", { side: HOME.name }));
    expect(textOf(panel!)).toContain(say("pad.timeCall.keepPlaying"));
    // m1: while the confirm is open its trigger is disabled (one live "Call time" for one action), and says so to assistive tech.
    expect(propsOf(byTestid("pad-time-call")!).disabled, "the trigger is disabled under its own confirm").toBe(true);
    expect(propsOf(byTestid("pad-time-call")!)["aria-expanded"]).toBe(true);
    expect(onCall, "only the confirm posts").not.toHaveBeenCalled();
    (propsOf(byTestid("pad-time-keep-playing")!).onClick as () => void)();
    expect(byTestid("pad-time-confirm-panel"), "Keep playing closes it, nothing sent").toBeUndefined();
    expect(propsOf(byTestid("pad-time-call")!).disabled, "closed: the trigger is live again").toBe(false);
    expect(onCall).not.toHaveBeenCalled();
    (propsOf(byTestid("pad-time-call")!).onClick as () => void)();
    (propsOf(byTestid("pad-time-confirm")!).onClick as () => void)();
    expect(onCall).toHaveBeenCalledTimes(1);

    // The console's own onCall is the seam to the scoring endpoint: one `core.time_called {}` at the ledger's tip.
    await (propsOf(el!).onCall as () => Promise<boolean>)();
    expect(api.posts.map((p) => [p.url, (p.json as { type: string }).type, (p.json as { expected_seq: number }).expected_seq, (p.json as { payload: unknown }).payload])).toEqual([
      ["/api/v1/fixtures/f1/events", "core.time_called", ledger.length, {}],
    ]);
  });

  it("RB7-T2: a level score confirms a draw", () => {
    const html = renderToStaticMarkup(<TimeCallControl offer={{ home: 15, away: 15, winner: null }} homeName="A" awayName="B" roundMinutes={null} busy={false} onCall={async () => true} />);
    expect(html).toContain(CALL);
    const island = renderIsland(TimeCallControl as never, { offer: { home: 15, away: 15, winner: null }, homeName: "A", awayName: "B", roundMinutes: null, busy: false, onCall: async () => true } as never);
    (propsOf(island.tree().find((e: ReactElement) => propsOf(e)["data-testid"] === "pad-time-call")!).onClick as () => void)();
    const panel = island.tree().find((e: ReactElement) => propsOf(e)["data-testid"] === "pad-time-confirm-panel")!;
    expect(textOf(panel)).toContain(say("pad.timeCall.confirmTitle", { score: "15–15" }));
    expect(textOf(panel)).toContain(say("pad.timeCall.confirmDraw"));
  });

  // What a STATIC render can reach (fix round 1, I-1): the doors decide "decided" from the server's state the page hands them (the
  // append answers `decided` for a Time, Task 9), and unmount the pad's board; the pad's OWN fold after a Time (its pipeline folds the
  // ledger in effects, which renderToStaticMarkup never runs) refuses a tap with `time_called_final` - witnessed by the RB7-R4 test
  // below (refusalText over that reason) and by module-client-time-called.test.ts (the pad's facts carry the Time).
  it("RB7-T2: after Time each door shows decided + take-back and no scoring control (the board unmounted; in play it is there)", () => {
    // 15–12 and Time: the engine's fold holds the Time, and the outcome is read through the app's ONE facts builder (`foldedFactsOf`).
    const winners = [...Array.from({ length: 12 }, () => ["H", "A"]).flat(), "H", "H", "H"];
    const ledger = [...ledgerOf(winners)];
    ledger.push(makeEnvelope(ledger.length + 1, { type: "core.time_called", payload: {} }));
    const fold = foldMatchWithStoppage(badminton, cfg as never, lineups, ledger, {});
    expect(fold.timeCall, "premise: the Time stands at 15–12").toMatchObject({ home: 15, away: 12 });
    const outcome = outcomeOf(badminton, foldedFactsOf(fold as never));
    expect(outcome, "the Time decided the match").not.toBeNull();

    // The positive control: the same door, the same ledger before the Time, in play - its board (`data-role="v3-tiles"`, the tile
    // grid pad-host mounts) and its Call time are in the markup, so the probes below can fail.
    const beforeTime = ledger.slice(0, -1);
    const inPlay = foldMatchWithStoppage(badminton, cfg as never, lineups, beforeTime, {});
    const BOARD = 'data-role="v3-tiles"';
    let checked = 0;
    for (const [door, live, decided] of [
      ["device link", deviceHtml("badminton", cfg, "americano", 15, beforeTime, inPlay.state, null), deviceHtml("badminton", cfg, "americano", 15, ledger, fold.state, outcome)],
      ["console", consoleHtml("badminton", cfg, "americano", 15, beforeTime, inPlay.state, null), consoleHtml("badminton", cfg, "americano", 15, ledger, fold.state, outcome)],
    ] as const) {
      expect(live, `${door} in play: its board is mounted (the probe can see it)`).toContain(BOARD);
      expect(live, `${door} in play: Call time is offered`).toContain(CALL);
      expect(decided, `${door}: no Call time on a decided match`).not.toContain(CALL);
      expect(decided, `${door}: the pad's board is unmounted - no scoring control`).not.toContain(BOARD);
      expect(decided, `${door}: no scoring tile`).not.toContain("data-tile-id=");
      checked++;
    }
    const device = deviceHtml("badminton", cfg, "americano", 15, ledger, fold.state, outcome);
    expect(device, "device link: decided").toContain(say("device.resultRecorded"));
    expect(device, "device link: the scorer's take-back").toContain('data-testid="device-void-mine"');
    const console = consoleHtml("badminton", cfg, "americano", 15, ledger, fold.state, outcome);
    expect(console, "console: the take-back of the last entry (the ledger's Void last)").toContain(`>${say("score.voidLast")}<`);
    expect(checked).toBe(2);
  });
});

describe("RB7-T6 the round length is shown, never timed", () => {
  it("RB7-T6: round length shown on the scorer and the panel; no clock runs", () => {
    const badminton = sportOf("badminton");
    const cfg = { ...(badminton.configSchema.parse(badminton.variants.bwf) as object), timed: true };
    const { ledger, state } = inPlay("badminton", cfg);
    const line = say("pad.timeCall.roundLength", { minutes: 15 });
    expect(line, "premise: the sentence names the minutes").toContain("15");
    let checked = 0;
    for (const html of [deviceHtml("badminton", cfg, "americano", 15, ledger, state), consoleHtml("badminton", cfg, "americano", 15, ledger, state)]) {
      expect(html).toMatch(new RegExp(`data-testid="pad-round-length"[^>]*>${line}<`));
      expect(html, "no countdown").not.toContain('role="timer"');
      checked++;
    }
    // No length to show: the row still offers Time (the minutes only label it).
    expect(deviceHtml("badminton", cfg, "americano", null, ledger, state)).not.toContain('data-testid="pad-round-length"');
    expect(deviceHtml("badminton", cfg, "americano", null, ledger, state)).toContain(CALL);
    expect(checked).toBe(2);
  });
});

describe("RB7-R4 a refused Time is said in the reader's language", () => {
  /** `americano.err.TIME_CALLED_NOT_OFFERED.time_called` and `engineErrorReason.ALREADY_DECIDED.time_called_final`, typed per locale. */
  const ALREADY: Record<Locale, string> = {
    en: "Time has already been called on this match; undo it to keep scoring.",
    es: "Ya se ha señalado el final por tiempo en este partido; deshazlo para seguir anotando.",
    fr: "La fin du temps a déjà été sifflée pour ce match ; annulez-la pour continuer à marquer.",
    nl: "De tijd is al afgeroepen voor deze wedstrijd; maak dat ongedaan om verder te scoren.",
  };
  const FINAL: Record<Locale, string> = {
    en: "Time has been called on this match; undo it to keep scoring.",
    es: "Se ha señalado el final por tiempo en este partido; deshazlo para seguir anotando.",
    fr: "La fin du temps a été sifflée pour ce match ; annulez-la pour continuer à marquer.",
    nl: "De tijd is afgeroepen voor deze wedstrijd; maak dat ongedaan om verder te scoren.",
  };
  const SERVER = "SERVER ENGLISH";

  it("RB7-R4: a tap after Time shows the localised sentence via refusalText, 4 locales", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const m = ((key: MessageKey, vars?: Record<string, string | number>) => t(DICTS[locale], key, vars)) as never;
      // A pad tap refused because another device called Time, and the pad's own fold refusing a tap after it.
      expect(refusalText({ code: TIME_CALLED_NOT_OFFERED, message: SERVER, reason: "time_called" } as never, m), locale).toBe(ALREADY[locale]);
      expect(refusalText({ code: "ALREADY_DECIDED", message: SERVER, reason: "time_called_final" } as never, m), locale).toBe(FINAL[locale]);
      // The Call time button's own refusal (both doors' chrome send): the same sentence, never the server's English.
      expect(scoringErrorText(TIME_CALLED_NOT_OFFERED, SERVER, m, "device.failed" as MessageKey, { reason: "time_called" }, locale), locale).toBe(ALREADY[locale]);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("Task 2 leftover: the console hands an active Time to the forfeit dialog", () => {
  it("X-AM-11 a standing Time on the console's ledger offers no Forfeit; the same ledger with the Time voided does", () => {
    // A stale /state (in play, no outcome) beside a ledger whose Time stands: only the console's `forfeitTimeCalled` hand-over can
    // withhold Forfeit here. Generic `score`, played once by its own generator.
    const generic = sportOf("generic");
    const cfg = { ...(generic.configSchema.parse(generic.variants.score) as object), timed: true };
    const { ledger, state } = inPlay("generic", cfg);
    const time = makeEnvelope(ledger.length + 1, { type: "core.time_called", payload: {} });
    const voided = makeEnvelope(ledger.length + 2, { type: "core.void", payload: {} }, time.id);
    const FORFEIT = 'data-testid="score-forfeit"';
    expect(consoleHtml("generic", cfg, "league", null, [...ledger, time, voided], state), "the Time voided: Forfeit offered").toContain(FORFEIT);
    expect(consoleHtml("generic", cfg, "league", null, [...ledger, time], state), "the Time stands: no Forfeit").not.toContain(FORFEIT);
    expect(UI["score.forfeit"], "premise: the control's label exists").toBeTruthy();
  });

});
