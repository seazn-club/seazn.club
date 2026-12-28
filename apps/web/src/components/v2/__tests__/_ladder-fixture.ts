// A ladder as `organiserLadder` hands it to the console: seven on it, two challenges open, one player gone.
// Tom (5) has challenged Kai (2) and the reply is late; Zed (4) has challenged Mia (1); Ana (3) is away; Bea (6) met Zed lately; Tom and Lou (7) have
// had no match yet, and Lou came after the start.
import { ladderSettingsOf } from "@/lib/ladder/settings";
import type { LadderBlock, OrganiserLadder } from "@/server/usecases/ladder";
import type { LadderQueueItem } from "@/server/usecases/ladder-selfserve";

type Rung = OrganiserLadder["rungs"][number];
const NAMES = ["Mia", "Kai", "Ana", "Zed", "Tom", "Bea", "Lou"];
const id = (name: string) => name.toLowerCase();
const block = (code: LadderBlock["code"], side: LadderBlock["side"] = null, extra: LadderBlock["extra"] = null): LadderBlock => ({ code, side, extra });
const played = block("LADDER_PLACE_PLAYED");
const out = block("LADDER_PLACE_OPEN_CHALLENGE");
const free = (name: string) => ({ entrant_id: id(name), blocked: null });
const stopped = (name: string, blocked: LadderBlock) => ({ entrant_id: id(name), blocked });
const sent = block("LADDER_CHALLENGE_SENT_LIMIT", "challenger", { max: 1 });
const received = block("LADDER_CHALLENGE_RECEIVED_LIMIT", "opponent", { max: 1 });

const rung = (name: string, over: Partial<Rung> = {}): Rung => ({
  entrant_id: id(name),
  name,
  rung: NAMES.indexOf(name) + 1,
  away: false,
  newcomer: false,
  place_blocked: played,
  reach: [],
  ...over,
});
const seat = (name: string) => ({ entrant_id: id(name), name, rung: NAMES.indexOf(name) + 1 });

export const ladder = (over: Partial<OrganiserLadder> = {}): OrganiserLadder => ({
  stage_id: "s1",
  started: true,
  finished: false,
  schedule_locked: false,
  settings: ladderSettingsOf({}),
  settings_locked: true,
  rungs: [
    rung("Mia"),
    rung("Kai", { reach: [stopped("Mia", received)] }),
    rung("Ana", { away: true, reach: [stopped("Kai", block("LADDER_CHALLENGER_AWAY", "challenger")), stopped("Mia", block("LADDER_CHALLENGER_AWAY", "challenger"))] }),
    rung("Zed", { reach: [stopped("Ana", block("LADDER_OPPONENT_AWAY", "opponent")), stopped("Kai", sent), stopped("Mia", block("LADDER_CHALLENGE_ALREADY_OPEN"))] }),
    rung("Tom", { place_blocked: out, reach: [stopped("Zed", sent), stopped("Ana", block("LADDER_OPPONENT_AWAY", "opponent")), stopped("Kai", block("LADDER_CHALLENGE_ALREADY_OPEN"))] }),
    rung("Bea", { reach: [free("Tom"), stopped("Zed", block("LADDER_REMATCH_COOLDOWN", null, { until: "2026-12-31T19:30:00.000Z", days: 7 })), stopped("Ana", block("LADDER_OPPONENT_AWAY", "opponent"))] }),
    rung("Lou", { newcomer: true, place_blocked: null, reach: [free("Bea"), free("Tom"), free("Zed")] }),
  ],
  challenges: [
    { fixture_id: "f1", challenger: seat("Tom"), opponent: seat("Kai"), status: "open", match_status: "scheduled", live_stale: false, issued_at: "2026-12-20T10:00:00.000Z", reply_due_at: "2026-12-23T10:00:00.000Z", reply_overdue: true, play_due_at: null, reported_by_entrant_id: null },
    { fixture_id: "f2", challenger: seat("Zed"), opponent: seat("Mia"), status: "open", match_status: "scheduled", live_stale: false, issued_at: "2026-12-23T10:00:00.000Z", reply_due_at: "2026-12-26T10:00:00.000Z", reply_overdue: false, play_due_at: null, reported_by_entrant_id: null },
  ],
  left: [{ entrant_id: "gil", name: "Gil", status: "withdrawn", left_at: "2026-12-15T12:00:00.000Z" }],
  ...over,
});

/** Tom (5) has beaten Kai (2) and reported it; Kai says that is wrong, with a note. */
export const queueItem = (over: Partial<LadderQueueItem> = {}): LadderQueueItem => ({
  fixture_id: "f1",
  reason: "disputed",
  fixture_no: 12,
  challenger: { entrant_id: "tom", name: "Tom" },
  opponent: { entrant_id: "kai", name: "Kai" },
  reply_due_at: "2026-12-23T23:59:59.999Z",
  play_due_at: "2026-12-30T23:59:59.999Z",
  report: {
    by_entrant_id: "tom",
    at: "2026-12-24T18:00:00.000Z",
    score: { kind: "totals", home: 3, away: 1 },
    headline: "3 — 1",
    winner_entrant_id: "tom",
    counts_at: null,
    disputed_at: "2026-12-24T20:00:00.000Z",
    dispute_note: "It was 2-2 when we stopped.",
  },
  ...over,
});

/** What a reader reads: the markup without its tags. */
export const words = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
