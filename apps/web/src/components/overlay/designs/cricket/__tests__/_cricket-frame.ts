// The cricket design's test frames (per-sport overlay T6a): a REAL ledger (`_cricket-ledger.ts`) through the loader's own
// steps — the fold (`foldFrom`), the cached replay, the cricket bundle and its naming step (`overlayCricketBundleIds` →
// `nameCricketBundle`), the recent window and the moment rules (`buildOverlayRecent` → `momentsFor`), the wire
// (`projectOverlayLiveData`) and the model (`overlayModel`) — so a frame here is one the page could be handed.
//
// INPUTS only. Every expected value in the tests that use this comes from the engine's scorecard of the same ledger
// (`ledger.scorecard()`), the dictionary, or the rulings — never from the design under test.
//
// Every person and team name is made up.
import { cricket } from "@seazn/engine/sports/cricket";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { overlayModel, type OverlayMsg } from "@/lib/overlay-model";
import { momentsFor, type OverlayMoment } from "@/lib/overlay-moments";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { t } from "@/lib/i18n-runtime";
import { foldFrom } from "@/server/engine-db/fold";
import { projectOverlayLiveData } from "@/server/overlay/project";
import {
  buildOverlayRecent,
  correctionRootOf,
  nameCricketBundle,
  overlayCricketBundleIds,
  replayDerived,
} from "@/server/overlay/recent";
import { CricketLedger } from "@/lib/__tests__/_cricket-ledger";
import type { OverlayFrame } from "../../types";
import { frameOf } from "../../__tests__/_frame";

const DICT = join(dirname(fileURLToPath(import.meta.url)), "../../../../../dictionaries");
export const dictOf = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(join(DICT, locale, "public.json"), "utf8")) as Record<string, string>;
/** The page's own `msg` (`overlay-core.tsx`: `t(props.dict, key, vars)`) over a locale's public dictionary. */
export const msgOf = (locale: string): OverlayMsg => {
  const dict = dictOf(locale);
  return (key, vars) => t(dict, key, vars);
};

/** A two-over innings: short enough to fold fast, long enough for a chase with a balls-left denominator. */
export const T4 = { ballsPerInnings: 24, minOversForResult: 1 };

export const SIDES: [{ id: string; name: string }, { id: string; name: string }] = [
  { id: "H", name: "Hawkridge Strollers" },
  { id: "A", name: "Ashby Royals" },
];
/** Batch 3's stress data (plan, v5 §5): the 43-character team and its opponent. */
export const STRESS_SIDES: [{ id: string; name: string }, { id: string; name: string }] = [
  { id: "H", name: "ROYAL WINCHESTER UNIVERSITY ATHLETIC CLUB II" },
  { id: "A", name: "ST. BARTHOLOMEW'S OLD BOYS" },
];

const HOME = ["Ravi Okafor", "Tom Ashdown", "Kit Merrow", "Ollie Pellow", "Dev Ranade", "Sam Quill", "Ned Harrow", "Luca Benn", "Finn Tarrant", "Abe Lusk", "Cal Dorne"];
const AWAY = ["Ike Varga", "Rory Penn", "Max Ostler", "Joel Fenn", "Arlo Tusk", "Hal Breck", "Ivo Strand", "Zed Marlow", "Lev Okoro", "Jonah Cole", "Wes Barrow"];
/** Every line-up member a made-up full name: `H-1` "Ravi Okafor" … `A-11` "Wes Barrow" (the line-up is `_cricket-fold.ts`'s). */
export const NAMES: Readonly<Record<string, string>> = Object.fromEntries([
  ...HOME.map((n, i) => [`H-${i + 1}`, n]),
  ...AWAY.map((n, i) => [`A-${i + 1}`, n]),
]);
/** The stress names on the people at the crease and the first bowler (the plan's two players, and one more). */
export const STRESS_NAMES: Readonly<Record<string, string>> = {
  ...NAMES,
  "H-1": "Alexandra Kowalczyk-Fitzgerald",
  "H-2": "Muhammad Abdurrahman Siddiqui",
  "A-11": "Christopher Montgomery-Whitfield",
};

export interface CricketFrameOpts {
  upTo?: number;
  names?: Readonly<Record<string, string>>;
  /** Ids the consent layer masked (`RecentPerson.masked`): their names arrive already shortened ("Kit M."). */
  masked?: ReadonlySet<string>;
  sides?: typeof SIDES;
  msg?: OverlayMsg;
  /** The slate's competition / stage (the match tag's label): the page passes it into the model, which carries it. */
  slateMeta?: { competition?: string; stage?: string };
  over?: Partial<OverlayFrame>;
}

/** The loader's snapshot of `l` through `upTo`, as the page's frame (nothing on air unless `over` says so). */
export function cricketFrame(l: CricketLedger, opts: CricketFrameOpts = {}): OverlayFrame {
  const upTo = opts.upTo ?? l.tip;
  const names = opts.names ?? NAMES;
  const msg = opts.msg ?? msgOf("en");
  const sides = opts.sides ?? SIDES;
  const personOf = (id: unknown) =>
    typeof id === "string" && names[id] !== undefined ? { name: names[id], masked: opts.masked?.has(id) ?? false } : undefined;
  const inputs = { sportKey: "cricket", module: cricket as never, cfg: l.cfg, lineups: l.lineups };
  const envelopes = l.envelopes(upTo);
  const active = l.active(upTo);
  const rootOf = correctionRootOf(envelopes);
  const replay = replayDerived({ ...inputs, active, rootOf });
  const ids = overlayCricketBundleIds(inputs, active, replay.breaksComplete ? replay.breaks : null);
  const bundle = nameCricketBundle(ids, personOf);
  const folded = foldFrom("fx-t6a", { ...inputs, envelopes, stageKind: null } as never);
  const recent = buildOverlayRecent({ active, sides: [sides[0].id, sides[1].id], personOf, derived: replay.bySeq, rootOf });
  const live = projectOverlayLiveData({
    row: { status: "in_play", summary: folded.summary as never, outcome: null, last_seq: upTo },
    folded,
    venueTz: "UTC",
    recent,
    cricketLive: bundle.live,
    cricketToss: bundle.toss,
    lastClosedOver: bundle.lastClosedOver,
    scoringStarted: bundle.scoringStarted,
    cricketInningsBreak: bundle.inningsBreak,
  });
  const model = overlayModel({
    sportKey: "cricket",
    data: live,
    sides,
    startLabel: null,
    clockLabel: null,
    msg,
    decidedTemplates: decidedOutcomeTemplates(msg),
    ...(opts.slateMeta === undefined ? {} : { slateMeta: opts.slateMeta }),
  });
  return frameOf({ sportKey: "cricket", live, model, msg, faces: { plan: null, cricket: live }, ...opts.over });
}

/** The moments the REAL cricket rules raise for the ledger's delivery at `seq` (both beats), in `frame`'s words. */
export function momentsAt(frame: OverlayFrame, seq: number): OverlayMoment[] {
  const recent = frame.live.recent ?? [];
  return momentsFor("cricket", recent, seq - 1, frame.msg, [SIDES[0].id, SIDES[1].id]).filter((m) => m.seq === seq);
}

export { CricketLedger };
