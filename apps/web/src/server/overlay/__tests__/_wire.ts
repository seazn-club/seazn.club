// Per-sport overlay groups 1-2 G3 — a ledger → the overlay's WIRE, through the loader's own pure body, with no database.
//
// A non-test module (the `_ledgers.ts` convention): the producers G3 adds (`breakCardMoment`, `matchWonMoment`, the new
// moment rules) read `OverlayLiveData`, and a hand-typed `recent` window would prove the fixture on both ends (AGENTS.md
// class 1). This runs the SAME chain `loadOverlayLiveData` does after its I/O — `foldOverlay` (the cached fold's body: the
// fold, the replay's `derived`, `decidedSeq`), `buildOverlayRecent` (the window, with each event's ROOT seq), `group1WireOf`
// (the group 1 / decision facts) and `projectOverlayLiveData` — over a ledger a test built through the engine's own
// schemas (`newLedger`). `personOf` is the consent stand-in: every id the line-up names reads as a plain name.
//
// What it leaves out is what needs a database: the sponsor plan, the cricket bundle (and with it cricket's `scoringStarted`) and the venue zone.
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { RecentPerson } from "@/lib/overlay-recent-types";
import { wireScoringStarted } from "@/lib/overlay-toss";
import { group1WireOf } from "../clock-sport";
import { foldOverlay } from "../load";
import { projectOverlayLiveData } from "../project";
import { buildOverlayRecent } from "../recent";
import type { LedgerRig } from "./_ledgers";

/** The consent stand-in: an id the line-up holds is named `Player <id>`, unmasked. */
export const namedPersonOf = (id: unknown): RecentPerson | undefined =>
  typeof id === "string" ? { name: `Player ${id}`, masked: false } : undefined;

export interface WireOpts {
  /** The row's `last_seq`: the fold is bounded at it (R40 rule 6). Default the ledger's tip. */
  lastSeq?: number;
  /** The row's status, as the write path would have stored it. */
  status?: string;
  personOf?: (id: unknown) => RecentPerson | undefined;
}

/** The wire a page would receive for `rig`'s ledger at `lastSeq`: the loader's own assembly, minus I/O. */
export function wireOf(rig: LedgerRig, opts: WireOpts = {}): OverlayLiveData {
  const lastSeq = opts.lastSeq ?? rig.events.length;
  const personOf = opts.personOf ?? namedPersonOf;
  const bundle = foldOverlay("fx-wire", rig.inputs(), lastSeq);
  const folded = bundle.folded;
  const status = opts.status ?? "in_play";
  if (folded === null) {
    return projectOverlayLiveData({ row: { status, summary: null, outcome: null, last_seq: null }, folded: null, venueTz: "UTC", sportKey: rig.key });
  }
  const derived = new Map(Object.entries(bundle.derived).map(([seq, d]) => [Number(seq), d]));
  const recent = buildOverlayRecent({
    active: folded.active,
    sides: [rig.home, rig.away],
    personOf,
    derived,
    rootOf: (seq) => bundle.roots[String(seq)] ?? seq,
  });
  return projectOverlayLiveData({
    row: {
      status,
      summary: folded.summary as OverlayLiveData["summary"],
      outcome: folded.outcome as OverlayLiveData["outcome"],
      last_seq: folded.lastSeq,
    },
    folded,
    venueTz: "UTC",
    sportKey: rig.key,
    recent,
    group1: group1WireOf({ fold: bundle.group1, replay: bundle, personOf }),
    // The loader's own line (`load.ts`: `scoringStarted: wireScoringStarted(sportKey, cricket.scoringStarted, active)`): the toss card
    // airs only while it is false. Cricket's value is its scorecard's (the bundle this helper leaves out), so cricket is not set here.
    ...(rig.key === "cricket" ? {} : { scoringStarted: wireScoringStarted(rig.key, false, folded.active) }),
  });
}
