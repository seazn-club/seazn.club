// W7a app PR A Task 10 fix round 1 (review I1; RB7-E2, E3, R4): both Start doors say an americano or mexicano refusal in the reader's
// language, off its code - never the server's English. Start draws the division's first stage (F10), so a 3-player americano, a session
// stored with no court, a team entrant, or a pair format the division cannot play is refused AT Start. Before this round both catches fell
// through to the wire's English: the launch card's confirm (`launch-actions.tsx`, `err.message`) and the schedule board's
// (`use-board-actions.ts` `fail()`, the "friendly" raw message).
//
// Driven through the REAL catch of each door (the launch card's Start -> confirm, the board hook's `act(".../start")`), with the wire error
// the client holds (`ApiV1Error`), in all four locales. The expected sentence is the dictionary entry for a key TYPED HERE (the copy each
// refusal must read), read from that locale's own ui.json - never the component's output. Pattern: launch-actions-double-elim-refusal and
// use-board-actions-double-elim-refusal (W6), with the locale bound per case instead of fixed to Spanish.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

const state = vi.hoisted(() => ({
  locale: "en" as "en" | "es" | "fr" | "nl",
  reject: null as null | (() => Promise<never>),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/acme/c/champs/d/padel",
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return { ...actual, apiV1: () => (state.reject ? state.reject() : Promise.resolve({})) };
});

vi.mock("@/components/i18n/dict-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/i18n/dict-provider")>();
  const { plural, t } = await import("@/lib/i18n-runtime");
  const dicts = {
    en: (await import("@/dictionaries/en/ui.json")).default,
    es: (await import("@/dictionaries/es/ui.json")).default,
    fr: (await import("@/dictionaries/fr/ui.json")).default,
    nl: (await import("@/dictionaries/nl/ui.json")).default,
  } as unknown as Record<string, Parameters<typeof t>[0]>;
  const msg = (key: string, vars?: Record<string, string | number>) => t(dicts[state.locale]!, key, vars);
  const msgPlural = (key: string, count: number, vars?: Record<string, string | number>) => plural(dicts[state.locale]!, key, count, state.locale, vars);
  return { ...actual, useMsg: () => msg, useMsgPlural: () => msgPlural, useLocaleOrDefault: () => state.locale };
});

import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { t } from "@/lib/i18n-runtime";
import { ApiV1Error } from "@/lib/client-v1";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { LaunchActions } from "../launch-actions";
import { StartConfirmDialog } from "../start-confirm-dialog";
import { useBoardActions, type BoardActions } from "../board/use-board-actions";
import type { BoardDivision, BoardFixture } from "../board/types";

type Locale = "en" | "es" | "fr" | "nl";
const DICTS = { en, es, fr, nl } as unknown as Record<Locale, Parameters<typeof t>[0]>;
const LOCALES: readonly Locale[] = ["en", "es", "fr", "nl"];

/** Each refusal Start can meet on an americano or mexicano first stage: the wire error, and the key (and facts) the organiser must read. */
const CASES: readonly { name: string; code: string; extra: Record<string, unknown>; server: string; key: string; vars?: Record<string, string | number> }[] = [
  {
    name: "F10: a 3-player americano",
    code: "STAGE_NOT_READY",
    extra: { reason: "americano_too_few_players", players: 3 },
    server: "an americano or mexicano needs at least 4 players; 3 can play",
    key: "americano.err.tooFewPlayers",
    vars: { players: 3 },
  },
  { name: "E3: no court", code: "STAGE_NOT_READY", extra: { reason: "americano_no_courts" }, server: "an americano or mexicano needs at least one court", key: "americano.err.noCourts" },
  { name: "a team entrant", code: "AMERICANO_TEAM_ENTRANT", extra: { entrant_ids: ["e1"] }, server: "SERVER ENGLISH: a team entrant cannot play an americano", key: "americano.err.AMERICANO_TEAM_ENTRANT" },
  { name: "a winner-only division (legacy)", code: "PAIR_FORMAT_NEEDS_SCORE", extra: {}, server: "SERVER ENGLISH: needs a score", key: "divset.err.pairFormatNeedsScore" },
  { name: "chess (legacy)", code: "CHESS_INDIVIDUAL_ONLY", extra: {}, server: "SERVER ENGLISH: chess is individual only", key: "divset.err.chessIndividualOnly" },
];

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function launchStart(): Promise<string> {
  const island = renderIsland(LaunchActions, {
    divisionId: "d1",
    orgSlug: "acme",
    compSlug: "champs",
    divSlug: "padel",
    status: "scheduled",
    canEdit: true,
    fixtures: [],
    // P1 G3 (#169): Start is offered once a match exists, so the refusal is met on a drawn division.
    fixturesExist: true,
    entrantNames: {},
    stages: [{ kind: "americano", progression: null, config: { mode: "americano", courtCount: 1, rounds: 3 } }],
    competitionStatus: "published",
    competitionVisibility: "public",
    viewerPlan: "pro",
    activeEntrants: 3,
  } as never);
  const button = island.tree().find((n) => propsOf(n)["data-testid"] === "launch-start-division") as ReactElement;
  expect(button, "premise: the launch card offers Start").toBeDefined();
  await (propsOf(button).onClick as () => void)();
  await flush();
  const dialog = island.tree().find((n) => n.type === StartConfirmDialog) as ReactElement;
  (propsOf(dialog) as { onConfirm: () => void }).onConfirm();
  await flush();
  await flush();
  return island.tree().map((n) => textOf(n)).join(" ");
}

// Stable module-level references: the hook resets its overrides on a new `fixtures` reference.
const DIVISIONS = [{ id: "d1", name: "Padel", seq: 1 } as unknown as BoardDivision];
const FIXTURES: BoardFixture[] = [];
async function boardStart(): Promise<string | null> {
  let latest: BoardActions | null = null;
  renderIsland(() => {
    latest = useBoardActions(DIVISIONS, FIXTURES, {}, {}, true);
    return null;
  }, {});
  const refused = await (latest as unknown as BoardActions).act("/api/v1/divisions/d1/start", "started");
  expect(refused, "a named refusal is not a gate question").toBeNull();
  return (latest as unknown as BoardActions).error;
}

describe("RB7-R4 both Start doors say an americano refusal in the reader's language", () => {
  it("RB7-E2 the launch card's Start: every americano refusal, in en/es/fr/nl, the dictionary's sentence, never the server's English", async () => {
    let checked = 0;
    for (const c of CASES)
      for (const locale of LOCALES) {
        state.locale = locale;
        state.reject = () => Promise.reject(new ApiV1Error(c.server, 422, c.code, c.extra));
        const want = t(DICTS[locale], c.key, c.vars);
        expect(want, `premise: ${c.key} exists in ${locale}`).not.toBe(c.key);
        if (locale !== "en") expect(want, `premise: ${c.key} is translated in ${locale}`).not.toBe(t(DICTS.en, c.key, c.vars));
        const text = await launchStart();
        expect(text, `${c.name} in ${locale}`).toContain(want);
        expect(text, `${c.name} in ${locale}: the server's English`).not.toContain(c.server);
        checked++;
      }
    expect(checked).toBe(CASES.length * LOCALES.length);
    expect(checked).toBe(20);
  });

  it("RB7-E2 the schedule board's Start: every americano refusal, in en/es/fr/nl, the dictionary's sentence, never the server's English", async () => {
    let checked = 0;
    for (const c of CASES)
      for (const locale of LOCALES) {
        state.locale = locale;
        state.reject = () => Promise.reject(new ApiV1Error(c.server, 422, c.code, c.extra));
        const error = await boardStart();
        expect(error, `${c.name} in ${locale}`).toBe(t(DICTS[locale], c.key, c.vars));
        checked++;
      }
    expect(checked).toBe(20);
  });

  it("RB7-R4 the negative pair: a code outside the family keeps each door's own fallback", async () => {
    state.locale = "es";
    state.reject = () => Promise.reject(new ApiV1Error("division has no stages to start", 422, "SOMETHING_ELSE", {}));
    expect(await launchStart()).toContain("division has no stages to start");
    expect(await boardStart()).toBe("division has no stages to start");
  });
});
