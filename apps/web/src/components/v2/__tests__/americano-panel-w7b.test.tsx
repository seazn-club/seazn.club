// W7a app PR B Task 5 (RB7-S1, S6, R4; R24 pick 1 "A", owner 332): the americano panel opens the SPORT'S OWN scorer. A court row is a link to the
// fixture's page by its number, with a "Score" chip ("Open" once settled); the panel posts no event and shows no score input. Class-free render
// (renderToStaticMarkup, and the hook harness for the mounted panel). Expected sentences come from the dictionary the screen reads, never typed.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { ApiV1Error } from "@/lib/client-v1";

const h = vi.hoisted(() => ({ calls: [] as { url: string; method?: string; json?: unknown }[], throws: null as unknown, view: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: async (url: string, options?: { method?: string; json?: unknown }) => {
      // Fix round 1 (m4): the body each request sends, so a Save test asserts what it PATCHes, not only where.
      h.calls.push({ url, method: options?.method, json: options?.json });
      if (h.throws !== null) throw h.throws;
      return h.view;
    },
  };
});

import { AmericanoPanel, MatchRow, SettingsCard, Standings } from "../americano-panel";
import { propsOf } from "@/components/__tests__/_hook-harness";
import { plural as pluralRuntime, t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import { americanoStandings, type StandingsFixture, type StandingsPerson, type StandingsRow } from "@/lib/americano-standings";
import { AMERICANO_MAX_PLAYERS } from "@seazn/engine/scheduling";
import { AMERICANO_MAX_COURTS, americanoCourtsMax } from "@/lib/americano-setup-refusals";

const UI = en as Record<string, string>;
const flush = () => new Promise((r) => setTimeout(r, 5));
const side = (id: string, label: string, score: number | null = null) => ({ entrant_id: id, label, score, players: [{ person_id: id + "a", name: label }] });
const court = (over: Record<string, unknown> = {}) => ({
  fixture_id: "fx1", fixture_no: 14, href: "/o/club/c/night/d/main/f/14", expunged: false, court: 2, status: "scheduled",
  team1: side("e1", "Ana / Bo"), team2: side("e2", "Cy / Di"), ...over,
});
const row = (match: ReturnType<typeof court>, canEdit = true) =>
  renderToStaticMarkup(<MatchRow sportKey="badminton" match={match as never} canEdit={canEdit} onRecorded={async () => {}} />);

describe("RB7-S6 the americano panel scores nothing itself", () => {
  it("RB7-S6 the panel posts no generic.result and shows no score inputs", async () => {
    h.calls.length = 0;
    h.throws = null;
    h.view = {
      stage_id: "s1", mode: "americano", settings: { byeCredit: "average", matchLength: "game_out", roundMinutes: null }, leaderboard: [],
      rounds: [{ round_no: 1, matches: [court(), court({ fixture_id: "fx2", fixture_no: 15, court: 1, status: "in_play" })] }],
    };
    const island = renderIsland(AmericanoPanel, { stageId: "s1", sportKey: "badminton", canEdit: true, revision: "r" });
    await flush();
    const rendered = renderToStaticMarkup(<MatchRow sportKey="badminton" match={court() as never} canEdit onRecorded={async () => {}} />);
    expect(rendered).not.toContain('type="number"');
    expect(rendered).not.toContain("<input");
    expect(rendered, "no Save score button").not.toMatch(/<button[^>]*>[^<]*Save score/);
    expect(h.calls.filter((c) => c.method === "POST"), "mounting posts nothing").toEqual([]);
    island.unmount?.();
  });
});

describe("RB7-S1 a court row opens that fixture's scorer", () => {
  it("RB7-S1 a court row opens that fixture's scorer at its fixture number", () => {
    const out = row(court());
    expect(out).toContain('data-testid="americano-score-fx1"');
    expect(out, "the link is the fixture's own address, by its number").toMatch(/<a[^>]*href="\/o\/club\/c\/night\/d\/main\/f\/14"/);
    expect(out).toContain(`>${UI["americano.score"]}<`);
    // A second court has its own number: the link follows the row, not the first court.
    expect(row(court({ fixture_id: "fx9", fixture_no: 21, href: "/o/club/c/night/d/main/f/21" }))).toContain('href="/o/club/c/night/d/main/f/21"');
  });

  it("RB7-S1 the chip says Score on a court still to play and Open once it is settled, a forfeit, or for a reader who cannot edit", () => {
    let checked = 0;
    for (const [status, canEdit, chip] of [
      ["scheduled", true, "americano.score"], ["in_play", true, "americano.score"],
      ["decided", true, "americano.open"], ["finalized", true, "americano.open"], ["forfeited", true, "americano.open"], ["abandoned", true, "americano.open"],
      ["scheduled", false, "americano.open"], ["in_play", false, "americano.open"],
    ] as const) {
      const out = row(court({ status }), canEdit);
      expect(out, `${status} editor=${canEdit}`).toContain(`>${UI[chip]}<`);
      expect(out, `${status}: the other word is not on the row`).not.toContain(`>${UI[chip === "americano.score" ? "americano.open" : "americano.score"]}<`);
      expect(out).toContain('href="/o/club/c/night/d/main/f/14"');
      checked++;
    }
    expect(checked).toBe(8);
  });

  it("R27 a cancelled or expunged court has no door; the court's points show", () => {
    for (const over of [{ status: "cancelled" }, { expunged: true, status: "abandoned" }]) {
      const out = row(court(over));
      expect(out, JSON.stringify(over)).not.toContain("americano-score-");
      expect(out).not.toContain("<a ");
      expect(out).not.toContain("no-show");
    }
    const decided = row(court({ status: "decided", team1: side("e1", "Ana / Bo", 21), team2: side("e2", "Cy / Di", 15) }));
    expect(decided).toMatch(/>21</);
    expect(decided).toMatch(/>15</);
    expect(decided).toContain(UI["americano.scored"]!);
  });

  it("the link's accessible name carries its visible chip word and the result, in every row state (WCAG 2.5.3)", () => {
    const states: { status: string; canEdit: boolean; chip: "americano.score" | "americano.open"; result: boolean }[] = [
      { status: "scheduled", canEdit: true, chip: "americano.score", result: false },
      { status: "in_play", canEdit: true, chip: "americano.score", result: false },
      { status: "decided", canEdit: true, chip: "americano.open", result: true },
      { status: "forfeited", canEdit: true, chip: "americano.open", result: false },
      { status: "abandoned", canEdit: true, chip: "americano.open", result: false },
      { status: "scheduled", canEdit: false, chip: "americano.open", result: false },
    ];
    let checked = 0;
    for (const st of states) {
      const over = { status: st.status, ...(st.result ? { team1: side("e1", "Ana / Bo", 21), team2: side("e2", "Cy / Di", 15) } : {}) };
      const out = row(court(over), st.canEdit);
      const name = /<a[^>]*aria-label="([^"]*)"/.exec(out)?.[1];
      expect(name, `${st.status} editor=${st.canEdit}: the link has a name`).toBeDefined();
      const decoded = name!.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
      expect(out, `${st.status}: the chip the name must contain is the one on screen`).toContain(`>${UI[st.chip]}<`);
      expect(decoded.toLowerCase(), `${st.status} editor=${st.canEdit}: the name contains the visible chip "${UI[st.chip]}"`).toContain(UI[st.chip]!.toLowerCase());
      for (const piece of ["2", "Ana / Bo", "Cy / Di"]) expect(decoded, `${st.status}: names ${piece}`).toContain(piece);
      if (st.result) for (const n of ["21", "15"]) expect(decoded, `${st.status}: reads the result ${n}`).toContain(n);
      checked++;
    }
    expect(checked, "6 row states").toBe(6);
  });

  it("every locale's link names open with their chip word, and the result one carries the result", () => {
    let checked = 0;
    for (const [locale, d] of [["en", en], ["es", es], ["fr", fr], ["nl", nl]] as const) {
      const dict = d as Record<string, string>;
      for (const [key, chip] of [["americano.scoreLinkAria", "americano.score"], ["americano.openLinkAria", "americano.open"], ["americano.openLinkResultAria", "americano.open"]] as const) {
        const t = dict[key]!;
        expect(t.toLowerCase(), `${locale} ${key} contains its chip "${dict[chip]}"`).toContain(dict[chip]!.toLowerCase());
        for (const v of ["{n}", "{home}", "{away}"]) expect(t, `${locale} ${key} has ${v}`).toContain(v);
        if (key === "americano.openLinkResultAria") for (const v of ["{a}", "{b}"]) expect(t, `${locale} ${key} has ${v}`).toContain(v);
        checked++;
      }
    }
    expect(checked, "3 names x 4 locales").toBe(12);
  });
});

describe("RB7-R4 a failed load says its sentence in the reader's language", () => {
  beforeEach(() => {
    h.calls.length = 0;
    h.view = null;
  });
  it("RB7-R4 a failed load shows the localised sentence", async () => {
    const serverEnglish = "stage boom";
    h.throws = new ApiV1Error(serverEnglish, 409, "NO_SHOW_ALREADY_SETTLED", {});
    const island = renderIsland(AmericanoPanel, { stageId: "s1", sportKey: "badminton", canEdit: true, revision: "r" });
    await flush();
    expect(island.text()).toContain(UI["americano.err.NO_SHOW_ALREADY_SETTLED"]!);
    expect(island.text()).not.toContain(serverEnglish);
    // An uncoded failure with no message of its own says the fallback.
    h.throws = "nope";
    island.rerender?.({ stageId: "s1", sportKey: "badminton", canEdit: true, revision: "r2" });
    await flush();
    expect(island.text()).toContain(UI["americano.failedLoad"]!);
    h.throws = null;
  });
});

// B4 batch-fix (B4 I-2): a court the table could not read is named on ITS row, in the reader's words - the door stays (open it to check),
// and a court read whole says nothing of it.
describe("B4 I-2 an unreadable court is named on its own row", () => {
  it("names the court the view marks AMERICANO_COURT_UNREADABLE, keeps its door, and says nothing on a readable court", () => {
    const bad = row(court({ status: "decided", unreadable: "AMERICANO_COURT_UNREADABLE" }));
    expect(bad).toContain('data-testid="americano-unreadable-fx1"');
    expect(bad).toContain(UI["americano.courtUnreadable"]!.replace(/'/g, "&#x27;"));
    expect(bad, "the door stays, to check the score").toContain('data-testid="americano-score-fx1"');
    for (const ok of [court({ status: "decided", unreadable: null }), court({ status: "decided" })]) expect(row(ok)).not.toContain("americano-unreadable-");
    // Fix round 1 (m2): the unreadable court shows its unreadable line, not "scored" beside it; a readable decided court says scored.
    const scored = `>${UI["americano.scored"]!}<`;
    expect(bad, "no scored beside the unreadable line").not.toContain(scored);
    expect(row(court({ status: "decided", unreadable: null })), "positive control: a readable decided court is scored").toContain(scored);
  });
  it("the sentence exists in all four locales", () => {
    let checked = 0;
    for (const d of [en, es, fr, nl] as Record<string, string>[]) {
      expect(d["americano.courtUnreadable"]?.length ?? 0).toBeGreaterThan(20);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// W7a app PR B Task 10 (RB7-T1, T6, A6, L6, O5, O8; R24 picks 3, 4, 5 "A"/"B", owner 332): the setup's timed rounds and round count, and the
// table's row chips. Expected sentences from the dictionary; expected numbers from the rulebook (RB7-A3) and the engine's declarations.
const say = (key: string, vars?: Record<string, string | number>) => t(en as Dict, key as never, vars);
const sayN = (key: string, n: number, vars?: Record<string, string | number>) => pluralRuntime(en as Dict, key, n, "en", vars);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const GAME_OUT = { byeCredit: "average" as const, matchLength: "game_out" as const, roundMinutes: null };

describe("RB7-T1 the timed setting asks its minutes, opening at 12 (R24 pick 3)", () => {
  beforeEach(() => {
    h.calls.length = 0;
    h.throws = null;
    h.view = null;
  });

  it("RB7-T1: the settings card opens at play-the-game-out; choosing timed asks minutes, opening at 12 (class 19)", async () => {
    const card = (settings: typeof GAME_OUT | { byeCredit: "average"; matchLength: "timed"; roundMinutes: number }) =>
      renderIsland(SettingsCard, { sportKey: "badminton", stageId: "s1", settings, locked: false, canEdit: true, onSaved: async () => {} });
    const island = card(GAME_OUT);
    const html0 = renderToStaticMarkup(<SettingsCard sportKey="badminton" stageId="s1" settings={GAME_OUT} locked={false} canEdit onSaved={async () => {}} />);
    expect(html0, "opens at play the game out").toMatch(/<input[^>]*checked=""[^>]*value="game_out"/);
    expect(html0, "and timed is not checked").not.toMatch(/<input[^>]*checked=""[^>]*value="timed"/);
    expect(html0, "timed is a live choice, not the retired '(not available yet)'").toMatch(/<input(?![^>]*disabled)[^>]*value="timed"/);
    expect(html0).toContain(`>${esc(say("americano.settings.matchLength.timed"))}<`);
    expect(html0, "no minutes asked before timed is chosen").not.toContain('data-testid="americano-round-minutes"');
    const timed = island.tree().find((e) => propsOf(e).value === "timed")!;
    (propsOf(timed).onChange as () => void)();
    const minutes = island.tree().find((e) => propsOf(e)["data-testid"] === "americano-round-minutes")!;
    expect(minutes, "choosing timed asks the minutes").toBeDefined();
    expect(propsOf(minutes)["data-minutes"], "opens at 12").toBe(12);
    const pressed = island.tree().filter((e) => propsOf(e)["aria-pressed"] === true).map((e) => propsOf(e)["data-testid"]);
    expect(pressed, "exactly the 12 chip is pressed").toEqual(["americano-round-minutes-12"]);
    // The chips are R24 pick 3's 10 · 12 · 15 · 20 · Other.
    const chips = island.tree().filter((e) => String(propsOf(e)["data-testid"] ?? "").startsWith("americano-round-minutes-") && propsOf(e)["data-testid"] !== "americano-round-minutes-hint").map((e) => propsOf(e)["data-testid"]);
    expect(chips).toEqual(["americano-round-minutes-10", "americano-round-minutes-12", "americano-round-minutes-15", "americano-round-minutes-20", "americano-round-minutes-other"]);
    // Save sends the timed setting with the minutes it opened at.
    (propsOf(island.tree().find((e) => propsOf(e)["data-testid"] === "americano-settings-save")!).onClick as () => void)();
    await flush();
    expect(h.calls.filter((c) => c.method === "PATCH").map((c) => c.url)).toEqual(["/api/v1/stages/s1"]);
    expect(h.calls.filter((c) => c.method === "PATCH").map((c) => c.json), "the body: timed, at the 12 it opened at").toEqual([
      { byeCredit: "average", matchLength: "timed", roundMinutes: 12 },
    ]);
    island.unmount?.();
    // A stored length off the chips opens Other with it; a stored chip length opens on its chip.
    const other = renderToStaticMarkup(<SettingsCard sportKey="badminton" stageId="s1" settings={{ byeCredit: "average", matchLength: "timed", roundMinutes: 25 }} locked={false} canEdit onSaved={async () => {}} />);
    expect(other).toMatch(/data-testid="americano-round-minutes-input"[^>]*value="25"|value="25"[^>]*data-testid="americano-round-minutes-input"/);
    expect(other).toMatch(/aria-pressed="true"[^>]*data-testid="americano-round-minutes-other"/);
    const fifteen = renderToStaticMarkup(<SettingsCard sportKey="badminton" stageId="s1" settings={{ byeCredit: "average", matchLength: "timed", roundMinutes: 15 }} locked={false} canEdit onSaved={async () => {}} />);
    expect(fifteen).toMatch(/aria-pressed="true"[^>]*data-testid="americano-round-minutes-15"/);
  });

  it("RB7-T1 Save sends the minutes; Other outside 5-120 cannot be saved", async () => {
    let sent: unknown = null;
    const island = renderIsland(SettingsCard, { sportKey: "badminton", stageId: "s1", settings: GAME_OUT, locked: false, canEdit: true, onSaved: async () => {} });
    (propsOf(island.tree().find((e) => propsOf(e).value === "timed")!).onChange as () => void)();
    (propsOf(island.tree().find((e) => propsOf(e)["data-testid"] === "americano-round-minutes-other")!).onClick as () => void)();
    const input = () => island.tree().find((e) => propsOf(e)["data-testid"] === "americano-round-minutes-input")!;
    expect(propsOf(input()).value, "Other opens at the chip it left").toBe("12");
    (propsOf(input()).onChange as (e: unknown) => void)({ target: { value: "121" } });
    const save = () => island.tree().find((e) => propsOf(e)["data-testid"] === "americano-settings-save")!;
    expect(propsOf(save()).disabled, "121 minutes cannot be saved").toBe(true);
    (propsOf(input()).onChange as (e: unknown) => void)({ target: { value: "45" } });
    expect(propsOf(save()).disabled).toBe(false);
    sent = propsOf(island.tree().find((e) => propsOf(e)["data-testid"] === "americano-round-minutes")!)["data-minutes"];
    expect(sent).toBe(45);
    (propsOf(save()).onClick as () => void)();
    await flush();
    expect(h.calls.filter((c) => c.method === "PATCH").map((c) => c.json), "the body carries the 45 typed").toEqual([
      { byeCredit: "average", matchLength: "timed", roundMinutes: 45 },
    ]);
    island.unmount?.();
  });
});

describe("RB7-A6 the Rounds stepper says what its number gives (R24 pick 4)", () => {
  const card = (rounds: number, players = 12, courts = 3, drawn = false) =>
    renderToStaticMarkup(<SettingsCard sportKey="badminton" stageId="s1" settings={GAME_OUT} locked={false} canEdit onSaved={async () => {}} plan={{ rounds, courts, players, drawn }} />);

  it("RB7-A6: rounds hint for 12 players on 3 courts = 11", () => {
    // RB7-A3: n ≡ 0 (mod 4) on an exact whist size (12 is one) with every court in play - n − 1 rounds partner everyone with everyone once.
    const full = card(11);
    expect(full).toMatch(/data-testid="americano-rounds-hint" data-hint="full"/);
    expect(full).toContain(esc(sayN("americano.settings.rounds.hint.full", 11, { n: 11 })));
    expect(full).toContain(esc(say("americano.settings.rounds.hint.fullOthers")));
    expect(sayN("americano.settings.rounds.hint.full", 11, { n: 11 }), "the pick's sentence").toBe("11 rounds: everyone partners everyone once.");
    // Fewer: no repeat, some pairs never meet - and the full length named. More: pairs repeat.
    const short = card(7);
    expect(short).toMatch(/data-hint="short"/);
    expect(short).toMatch(/data-testid="americano-rounds-full-at" data-full="11"/);
    expect(card(12)).toMatch(/data-hint="long"/);
    // Two courts for twelve: no length partners everyone once (two courts seat 8 of 12 a round), so no "full" line at 11.
    expect(card(11, 12, 2)).not.toMatch(/data-hint="full"/);
    expect(card(11, 12, 2)).not.toContain("americano-rounds-full-at");
  });

  it("RB7-A6 the count is set by the stepper until the rounds are drawn", async () => {
    h.calls.length = 0;
    h.throws = null;
    const island = renderIsland(SettingsCard, { sportKey: "badminton", stageId: "s1", settings: GAME_OUT, locked: false, canEdit: true, onSaved: async () => {}, plan: { rounds: 11, courts: 3, players: 12, drawn: false } });
    const testid = (id: string) => island.tree().find((e) => propsOf(e)["data-testid"] === id)!;
    expect(propsOf(testid("americano-rounds"))["data-rounds"]).toBe(11);
    (propsOf(testid("americano-rounds-plus")).onClick as () => void)();
    expect(propsOf(testid("americano-rounds"))["data-rounds"]).toBe(12);
    (propsOf(testid("americano-rounds-minus")).onClick as () => void)();
    (propsOf(testid("americano-rounds-minus")).onClick as () => void)();
    expect(propsOf(testid("americano-rounds"))["data-rounds"]).toBe(10);
    (propsOf(testid("americano-settings-save")).onClick as () => void)();
    await flush();
    expect(h.calls.filter((c) => c.method === "PATCH").map((c) => c.json), "m4: the body carries the count, and no courts (unchanged)").toEqual([
      { byeCredit: "average", matchLength: "game_out", rounds: 10 },
    ]);
    island.unmount?.();
    const drawn = card(11, 12, 3, true);
    expect(drawn).toMatch(/data-testid="americano-rounds-plus"[^>]*disabled=""|disabled=""[^>]*data-testid="americano-rounds-plus"/);
    expect(drawn).toContain(esc(say("americano.settings.rounds.drawn")));
  });
});

// Fix round 1 (I-3; T7's C1): the session's courts on the card, beside Rounds - the same stepper, 1 to ⌊players ÷ 4⌋ (at most 8), opening at
// the stored courts (class 19). The Rounds hint is worked out on the courts the stepper shows.
describe("RB7-A6 I-3 the Courts stepper sets the courts the rounds are drawn on", () => {
  beforeEach(() => {
    h.calls.length = 0;
    h.throws = null;
    h.view = null;
  });
  const island = (plan: { rounds: number | null; courts: number | null; players: number; drawn: boolean }) =>
    renderIsland(SettingsCard, { sportKey: "badminton", stageId: "s1", settings: GAME_OUT, locked: false, canEdit: true, onSaved: async () => {}, plan });
  const at = (i: ReturnType<typeof island>) => (id: string) => i.tree().find((e) => propsOf(e)["data-testid"] === id)!;

  it("I-3: 12 players on 3 courts - the hint offers \"everyone partners everyone once\"; on 2 it does not", () => {
    const card = island({ rounds: 11, courts: 2, players: 12, drawn: false });
    const testid = at(card);
    expect(propsOf(testid("americano-courts"))["data-courts"], "class 19: opens at the stored 2").toBe(2);
    expect(propsOf(testid("americano-rounds-hint"))["data-hint"], "2 courts seat 8 of 12: no full rotation").not.toBe("full");
    (propsOf(testid("americano-courts-plus")).onClick as () => void)();
    expect(propsOf(testid("americano-courts"))["data-courts"]).toBe(3);
    expect(propsOf(testid("americano-rounds-hint"))["data-hint"], "3 courts, 11 rounds: everyone partners everyone once").toBe("full");
    expect(propsOf(testid("americano-courts-plus")).disabled, "12 players fill 3 courts: the top").toBe(true);
    card.unmount?.();
  });

  it("I-3 class 19: the stepper opens at the stored courts; none stored, at the courts the players fill; the range is 1..min(⌊n/4⌋, 8)", () => {
    const cases: [plan: { courts: number | null; players: number }, opens: number, max: number][] = [
      [{ courts: 3, players: 12 }, 3, 3],
      [{ courts: 1, players: 12 }, 1, 3],
      [{ courts: null, players: 12 }, 3, 3],
      [{ courts: 8, players: 32 }, 8, 8],
      [{ courts: null, players: 32 }, 8, 8],
      [{ courts: 5, players: 33 }, 5, 8],
      [{ courts: null, players: 3 }, 1, 1],
      // Fix round 2 (N1): courts stored for a bigger field open at the top the players fill, never above it.
      [{ courts: 8, players: 12 }, 3, 3],
      [{ courts: 4, players: 7 }, 1, 1],
    ];
    let checked = 0;
    for (const [p, opens, max] of cases) {
      const html = renderToStaticMarkup(<SettingsCard sportKey="badminton" stageId="s1" settings={GAME_OUT} locked={false} canEdit onSaved={async () => {}} plan={{ rounds: 7, ...p, drawn: false }} />);
      const at = `${p.players} players, stored ${p.courts}`;
      expect(html, at).toContain(`data-testid="americano-courts" data-courts="${opens}" data-max="${max}"`);
      expect(html, `${at}: the value says it`).toContain(`>${esc(sayN("americano.settings.courts.count", opens, { n: opens, venue: "court", venues: "courts" }))}<`);
      expect(html, `${at}: − at 1 is disabled`).toMatch(opens === 1 ? /disabled=""[^>]*data-testid="americano-courts-minus"|data-testid="americano-courts-minus"[^>]*disabled=""/ : /data-testid="americano-courts-minus"(?![^>]*disabled)/);
      checked++;
    }
    expect(checked).toBe(cases.length);
    // The top is the engine's: ⌊AMERICANO_MAX_PLAYERS ÷ 4⌋ (the constant is typed import-free for the OpenAPI generator).
    expect(AMERICANO_MAX_COURTS).toBe(Math.floor(AMERICANO_MAX_PLAYERS / 4));
    expect(americanoCourtsMax(10_000)).toBe(AMERICANO_MAX_COURTS);
  });

  it("N1, T15 F9 (m-9): stored courts above the top open clamped and Save keeps the stored choice; only a press of the stepper sends courts", async () => {
    const card = island({ rounds: 11, courts: 8, players: 12, drawn: false });
    const testid = at(card);
    expect(propsOf(testid("americano-courts"))["data-courts"], "opens at 3, the courts 12 players fill").toBe(3);
    expect(propsOf(testid("americano-courts-plus")).disabled, "at its top").toBe(true);
    // differential: the clamp was a change, and Save stored it - 20 more sign-ups then stayed on 3 courts.
    expect(propsOf(testid("americano-settings-save")).disabled, "the clamp is the field's, not a change of the organiser's").toBe(true);
    (propsOf(card.tree().find((e) => propsOf(e).value === "none")!).onChange as () => void)();
    (propsOf(testid("americano-settings-save")).onClick as () => void)();
    await flush();
    expect(h.calls.filter((c) => c.method === "PATCH").map((c) => c.json), "another setting saved: the 8 courts stay stored").toEqual([{ byeCredit: "none", matchLength: "game_out" }]);
    card.unmount?.();
    h.calls.length = 0;
    const moved = island({ rounds: 11, courts: 8, players: 12, drawn: false });
    const m = at(moved);
    (propsOf(m("americano-courts-minus")).onClick as () => void)();
    (propsOf(m("americano-settings-save")).onClick as () => void)();
    await flush();
    expect(h.calls.filter((c) => c.method === "PATCH").map((c) => c.json), "3 -> 2 pressed: the new choice").toEqual([{ byeCredit: "average", matchLength: "game_out", courtCount: 2 }]);
    moved.unmount?.();
    h.calls.length = 0;
    // Drawn: the courts are the draw's - a bye-credit change saves without them (no AMERICANO_COURTS_DRAWN).
    const drawn = island({ rounds: 11, courts: 8, players: 12, drawn: true });
    const d = at(drawn);
    expect(propsOf(d("americano-courts"))["data-courts"]).toBe(3);
    (propsOf(drawn.tree().find((e) => propsOf(e).value === "none")!).onChange as () => void)();
    (propsOf(d("americano-settings-save")).onClick as () => void)();
    await flush();
    expect(h.calls.filter((c) => c.method === "PATCH").map((c) => c.json)).toEqual([{ byeCredit: "none", matchLength: "game_out" }]);
    drawn.unmount?.();
  });

  it("T15 F9 (m-8): the Rounds stepper stops at 60, the most the doors take", () => {
    const opens = (rounds: number) => renderToStaticMarkup(<SettingsCard sportKey="badminton" stageId="s1" settings={GAME_OUT} locked={false} canEdit onSaved={async () => {}} plan={{ rounds, courts: 3, players: 12, drawn: false }} />);
    const plusOff = /data-testid="americano-rounds-plus"[^>]*disabled=""|disabled=""[^>]*data-testid="americano-rounds-plus"/;
    expect(opens(60)).toMatch(plusOff);
    expect(opens(59)).not.toMatch(plusOff);
  });

  it("T15 fix round 2 (B-5): a count stored past 60 steps down to 60 in one press, and Save leaves it alone until it moves", async () => {
    // differential: today minus goes 70, 69, 68 ..., each of which Save is refused.
    const card = island({ rounds: 70, courts: 3, players: 12, drawn: false });
    const testid = at(card);
    (propsOf(card.tree().find((e) => propsOf(e).value === "none")!).onChange as () => void)();
    (propsOf(testid("americano-settings-save")).onClick as () => void)();
    await flush();
    expect(h.calls.filter((c) => c.method === "PATCH").map((c) => c.json), "the stored 70 is not sent back").toEqual([{ byeCredit: "none", matchLength: "game_out" }]);
    (propsOf(testid("americano-rounds-minus")).onClick as () => void)();
    expect(propsOf(testid("americano-rounds"))["data-rounds"]).toBe(60);
    (propsOf(testid("americano-rounds-minus")).onClick as () => void)();
    expect(propsOf(testid("americano-rounds"))["data-rounds"], "then one at a time").toBe(59);
    card.unmount?.();
  });

  it("I-3 Save sends the courts picked (m4: the body), only when they moved; drawn, the courts are read-only with the reason", async () => {
    const card = island({ rounds: 11, courts: 3, players: 12, drawn: false });
    const testid = at(card);
    (propsOf(testid("americano-courts-minus")).onClick as () => void)();
    expect(propsOf(testid("americano-courts"))["data-courts"]).toBe(2);
    (propsOf(testid("americano-settings-save")).onClick as () => void)();
    await flush();
    expect(h.calls.filter((c) => c.method === "PATCH").map((c) => c.json)).toEqual([{ byeCredit: "average", matchLength: "game_out", courtCount: 2 }]);
    card.unmount?.();
    const drawn = renderToStaticMarkup(<SettingsCard sportKey="badminton" stageId="s1" settings={GAME_OUT} locked={false} canEdit onSaved={async () => {}} plan={{ rounds: 11, courts: 3, players: 12, drawn: true }} />);
    for (const b of ["americano-courts-minus", "americano-courts-plus"]) expect(drawn, b).toMatch(new RegExp(`data-testid="${b}"[^>]*disabled=""|disabled=""[^>]*data-testid="${b}"`));
    expect(drawn).toContain(esc(say("americano.settings.courts.drawn", { venues: "courts" })));
    // A mexicano (no round count): the courts, and no Rounds stepper.
    const mex = renderToStaticMarkup(<SettingsCard sportKey="badminton" stageId="s1" settings={GAME_OUT} locked={false} canEdit onSaved={async () => {}} plan={{ rounds: null, courts: 2, players: 8, drawn: false }} />);
    expect(mex).toContain('data-testid="americano-courts"');
    expect(mex).not.toContain('data-testid="americano-rounds"');
    let checked = 0;
    for (const d of [en, es, fr, nl] as Record<string, string>[]) {
      for (const k of ["americano.settings.courts", "americano.settings.courts.fewer", "americano.settings.courts.more", "americano.settings.courts.count.one", "americano.settings.courts.count.other", "americano.settings.courts.hint", "americano.settings.courts.drawn", "americano.err.AMERICANO_COURTS_DRAWN"]) {
        expect(d[k]?.length ?? 0, k).toBeGreaterThan(2);
      }
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("RB7-T6 the panel shows a timed session's round length", () => {
  it("RB7-T6: round length shown on the scorer and the panel; no clock runs (the panel)", async () => {
    h.calls.length = 0;
    h.throws = null;
    h.view = { stage_id: "s1", mode: "americano", settings: { byeCredit: "average", matchLength: "timed", roundMinutes: 15 }, leaderboard: [], rounds: [] };
    const island = renderIsland(AmericanoPanel, { stageId: "s1", sportKey: "badminton", canEdit: true, revision: "r" });
    await flush();
    const chip = island.tree().find((e) => propsOf(e)["data-testid"] === "americano-round-length");
    expect(chip, "the header chip").toBeDefined();
    expect(island.text()).toContain(say("americano.roundLength", { minutes: 15 }));
    expect(island.tree().some((e) => propsOf(e).role === "timer"), "no countdown").toBe(false);
    island.unmount?.();
    h.view = { stage_id: "s1", mode: "americano", settings: GAME_OUT, leaderboard: [], rounds: [] };
    const plain = renderIsland(AmericanoPanel, { stageId: "s1", sportKey: "badminton", canEdit: true, revision: "r" });
    await flush();
    expect(plain.tree().some((e) => propsOf(e)["data-testid"] === "americano-round-length"), "game out: no length").toBe(false);
    plain.unmount?.();
  });
});

describe("RB7-L6 O5 O8 the table's rows say why (R24 pick 5)", () => {
  const rowOf = (over: Partial<StandingsRow> & { person_id: string; name: string; place: number }): StandingsRow => ({
    shared: false, points: 40, credit: 0, total: 40, pointsTenths: 400, creditTenths: 0, split: false, diff: 0, won: 2, drawn: 0, games: 4, byes: 0, credits: 0, ...over,
  });
  const ROWS: StandingsRow[] = [
    rowOf({ person_id: "ana", name: "Ana Ruiz", place: 1, shared: true, split: true, total: 96, pointsTenths: 960 }),
    rowOf({ person_id: "hugo", name: "Hugo Weiss", place: 1, shared: true, split: true, total: 96, pointsTenths: 960 }),
    rowOf({ person_id: "ben", name: "Ben Okafor", place: 3, total: 88, pointsTenths: 880 }),
    rowOf({ person_id: "cleo", name: "Cleo Marsh", place: 4, total: 71, pointsTenths: 710 }),
    rowOf({ person_id: "gia", name: "Gia Romano", place: 5, total: 52, pointsTenths: 520 }),
  ];
  const CHANGES = [
    { person_id: "cleo", joined_before_round: 1, left_after_round: 5, returned_before_round: null },
    { person_id: "gia", joined_before_round: 4, left_after_round: null, returned_before_round: null },
  ];
  const html = renderToStaticMarkup(<Standings rows={ROWS} fieldChanges={CHANGES} />);
  const chip = (testid: string) => new RegExp(`data-testid="${testid}"[^>]*>([^<]*)<`).exec(html)?.[1];

  it("RB7-L6: split label", () => {
    for (const id of ["ana", "hugo"]) expect(chip(`americano-row-split-${id}`), id).toBe(say("americano.row.split"));
    for (const id of ["ben", "cleo", "gia"]) expect(html, `${id}: no split`).not.toContain(`americano-row-split-${id}`);
  });

  it("RB7-O8: \"left after round 5\" row stays ranked", () => {
    expect(chip("americano-row-left-cleo")).toBe(say("americano.row.left", { round: 5 }));
    expect(say("americano.row.left", { round: 5 })).toBe("left after round 5");
    // Her row is still on the table, in its place by its points: after Ben (3), before Gia (5).
    const order = ["Ben Okafor", "Cleo Marsh", "Gia Romano"].map((n) => html.indexOf(`>${n}<`));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("RB7-O5: joiner's row shows the round joined", () => {
    expect(chip("americano-row-joined-gia")).toBe(say("americano.row.joined", { round: 4 }));
    // A player there from round 1 shows no joined chip, even beside a leave.
    expect(html).not.toContain("americano-row-joined-cleo");
    let checked = 0;
    for (const d of [en, es, fr, nl] as Record<string, string>[]) {
      for (const k of ["americano.row.split", "americano.row.left", "americano.row.joined"]) expect(d[k]?.length ?? 0, k).toBeGreaterThan(5);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("RB7-O5 fix round 1 (I-2): \"joined round N\" only for a round of the night - none past an americano's last round", () => {
    // Gia joined before round 4. On a night of 5 rounds that is a round she plays: the chip. On a night of 3 there is no round 4 (she was
    // added after every round started, Task 8 m3): no chip. A mexicano's next round is still to come: no bound (lastRound null).
    const at = (lastRound: number | null) => renderToStaticMarkup(<Standings rows={ROWS} fieldChanges={CHANGES} lastRound={lastRound} />);
    expect(at(5), "round 4 of 5: the chip").toContain('data-testid="americano-row-joined-gia"');
    expect(at(4), "round 4 of 4: the chip").toContain('data-testid="americano-row-joined-gia"');
    expect(at(3), "round 4 of a 3-round night: no chip").not.toContain('data-testid="americano-row-joined-gia"');
    expect(at(3), "her row stays on the table").toContain(">Gia Romano<");
    expect(at(3), "the leave chip is not gated by it").toContain('data-testid="americano-row-left-cleo"');
    expect(at(null), "no bound: the chip").toContain('data-testid="americano-row-joined-gia"');
  });
});

describe("ruling defect I-2: a person withdrawn without entering the field has no row (the product's table, rendered)", () => {
  // The rows are `americanoStandings`' own over one played court - the table the panel and the stored table read - so the render shows
  // what the product ranks, not a list typed here. Zoe was withdrawn before her first round (never in the field: left after round 1,
  // joined before round 2); Eve joined before round 2 and is still in the field - a zero row that IS hers to hold.
  const side = (entrant_id: string, persons: string[], score: number) => ({ entrant_id, persons, score });
  const FIXTURES: StandingsFixture[] = [{
    id: "fx1", round_no: 1, created_at: "2026-12-01T19:00:00.000Z", status: "decided", expunged: false,
    home: side("p1", ["ana", "ben"], 21), away: side("p2", ["cleo", "dan"], 15), forfeit_by: null, absent: [], winner: "home",
  }];
  const person = (person_id: string, name: string, over: Partial<StandingsPerson> = {}): StandingsPerson =>
    ({ person_id, name, active: true, joined_before_round: 1, left_at: null, left_after_round: null, returned_before_round: null, ...over });
  const PERSONS: StandingsPerson[] = [
    person("ana", "Ana Ruiz"), person("ben", "Ben Okafor"), person("cleo", "Cleo Marsh"), person("dan", "Dan Ito"),
    person("eve", "Eve Laine", { joined_before_round: 2 }),
    person("zoe", "Zoe Lane", { active: false, joined_before_round: 2, left_after_round: 1, left_at: "2026-12-01T19:05:00.000Z" }),
  ];
  const rows = americanoStandings(PERSONS, FIXTURES, { byeCredit: "average", matchLength: "game_out", roundMinutes: null });
  const html = renderToStaticMarkup(<Standings rows={rows} fieldChanges={[]} />);

  it("no row, no zero row, for her; every other player keeps theirs, the joiner's zero row included", () => {
    expect(rows.map((r) => r.person_id).sort(), "the table ranks the five in the field").toEqual(["ana", "ben", "cleo", "dan", "eve"]);
    expect(html, "no row for her").not.toContain('data-testid="americano-row-zoe"');
    expect(html, "her name is nowhere on the table").not.toContain("Zoe Lane");
    let checked = 0;
    for (const id of ["ana", "ben", "cleo", "dan", "eve"]) {
      expect(html, `${id}: a row`).toContain(`data-testid="americano-row-${id}"`);
      checked++;
    }
    expect(checked).toBe(5);
    expect(rows.find((r) => r.person_id === "eve")?.games, "the joiner's own zero row").toBe(0);
  });

  it("a departed person who WAS in the field keeps her row (the same Zoe, left after round 1 having joined before it)", () => {
    const sat = PERSONS.map((p) => (p.person_id === "zoe" ? { ...p, joined_before_round: 1 } : p));
    const kept = americanoStandings(sat, FIXTURES, { byeCredit: "average", matchLength: "game_out", roundMinutes: null });
    expect(kept.find((r) => r.person_id === "zoe")?.byes, "she sat round 1: her bye stands, and so does her row").toBe(1);
  });
});

// T15 F10 (review m-6, m-10, m-11): the panel says the server's own facts - its settings lock, a walkover, the points so far.
describe("T15 F10 the panel reads the server's facts", () => {
  const lockedOf = async (over: Record<string, unknown>, status: string) => {
    h.throws = null;
    h.view = {
      stage_id: "s1", mode: "americano", settings: { byeCredit: "average", matchLength: "game_out", roundMinutes: null }, leaderboard: [],
      rounds: [{ round_no: 1, matches: [court({ status })] }], ...over,
    };
    const island = renderIsland(AmericanoPanel, { stageId: "s1", sportKey: "badminton", canEdit: true, revision: "r" });
    await flush();
    const card = island.tree().find((el) => el.type === SettingsCard);
    expect(card, "premise: the card is on the panel").toBeDefined();
    const locked = propsOf(card!).locked;
    island.unmount?.();
    return locked;
  };

  it("m-6 the card locks on the view's settings_locked, not on a court's status", async () => {
    // differential: today [false, true] - open after a note (the Save is then refused), locked by a court a withdrawal voided before play.
    expect([await lockedOf({ settings_locked: true }, "scheduled"), await lockedOf({ settings_locked: false }, "abandoned")]).toEqual([true, false]);
  });

  it("m-10 a walkover is tagged on a forfeited and on a finalized court, never as scored; a played finalized court is scored", () => {
    const [walkover, scored] = [UI["americano.walkover"]!, UI["americano.scored"]!];
    const tags = (over: Record<string, unknown>) => [row(court(over)).includes(walkover), row(court(over)).includes(scored)];
    expect(tags({ status: "forfeited", walkover: true })).toEqual([true, false]);
    expect(tags({ status: "finalized", walkover: true }), "today [false, true]").toEqual([true, false]);
    expect(tags({ status: "finalized", walkover: false, team1: side("e1", "Ana / Bo", 5), team2: side("e2", "Cy / Di", 3) })).toEqual([false, true]);
  });

  it("m-11 the points so far are in the link's name, in four locales, beside the visible chip word", () => {
    const live = court({ status: "in_play", team1: side("e1", "Ana / Bo", 5), team2: side("e2", "Cy / Di", 3) });
    expect(row(live)).toMatch(/>5<\/span>[\s\S]*>3<\/span>/);
    const want = t(en as unknown as Dict, "americano.scoreLinkLiveAria", { venue: "court", n: 2, home: "Ana / Bo", away: "Cy / Di", a: 5, b: 3 });
    expect(row(live)).toContain(`aria-label="${want}"`);
    expect(row(court({ status: "in_play" })), "no points read: the plain name").toContain(`aria-label="${t(en as unknown as Dict, "americano.scoreLinkAria", { venue: "court", n: 2, home: "Ana / Bo", away: "Cy / Di" })}"`);
    let checked = 0;
    for (const dict of [en, es, fr, nl] as unknown as Record<string, string>[]) {
      const raw = dict["americano.scoreLinkLiveAria"]!;
      for (const v of ["{n}", "{home}", "{away}", "{a}", "{b}"]) expect(raw).toContain(v);
      expect(raw.startsWith(dict["americano.score"]!), "WCAG 2.5.3: it opens with the chip's word").toBe(dict["americano.scoreLinkAria"]!.startsWith(dict["americano.score"]!));
      checked++;
    }
    expect(checked).toBe(4);
  });
});
