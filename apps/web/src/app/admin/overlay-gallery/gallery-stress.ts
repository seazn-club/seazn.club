// The staff gallery's stress mode — owner ruling (1), 2026-10-19 (PR #982): gallery check 4c drives every Result card
// through the REAL result producer and the REAL headline ladder, in every locale, with every decided sentence and a
// long winner. Staff-only by the page's own `requireStaff`, and inert without its parameters.
//
//   ?decided=<fixture.decidedBy key>  every winner-bearing decided template becomes that key's sentence
//   ?name=<text>                      the HOME side's display name
//   ?away=<text>                      the AWAY side's display name; absent, the away side keeps the gallery's own
//                                     43-character club name — so `?name=` alone still airs two DIFFERENT long names
//                                     (a real fixture: the codes, the tiles and the winner token all tell them apart),
//                                     never one name on both sides
//   ?code=<text>                      both sides' explicit short name (`OverlaySideInput.short`, the producer's code;
//                                     the model reads it and cuts it to `BADGE_MAX_CHARS`, as it does any producer's —
//                                     the widest four drive the Result ladder's last rung, gallery check 4c)
//   ?clock=<period>.<seconds>         FOOTBALL's live sample holds this match-time reading, paused (S2-5 ruling 110):
//                                     `ET_H2.1800` is `120+15:00`, the widest the bug's clock cell must hold. Read
//                                     under 2 × 45 with 2 × 15 of extra time (`STRESS_MATCH_TIME`)
//   ?elapsed=<seconds>                EVERY sample's match started that long before the request (R25, per-sport
//                                     overlay T1 Step 9a): the bug header's match timer reads it, so gallery's fit
//                                     check can hold an `h:mm:ss` reading beside the longest period label
//   ?sport=<key>[,<key>...]           only those sports' cells are drawn (the header chips link ONE; a sweep that reads
//                                     four sports' cards asks for the four): a load of the whole page hydrates every
//                                     cell (CI, run 47705654742: ~9.5 s) and a one-sport load ~1 s, so gallery check 4c,
//                                     which loads the page ~70 times, loads only the sports it reads. Absent, empty or
//                                     only unknown keys is the DEFAULT sport (badminton), never every sport: the whole
//                                     page is a heavy load staff rarely want (owner, 2026-12-07)
//   ?sport=all                        every sport's cells (the "All sports" chip; every e2e sweep over the whole page)
import type { OverlaySideInput } from "@/lib/overlay-model";
import type { DecidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { clockPeriodsOf, type MatchTimeCfg } from "@/components/v2/scorepad/v3/skins/football-match-time";

/** The `{score}` a forced sentence shows — every cell, whatever its outcome carries. */
export const STRESS_SCORE = "4–3";
const NAME_MAX = 120;
const CODE_MAX = 40;

export interface GalleryStress {
  decided: string | null;
  /** The home side's name. */
  name: string | null;
  /** The away side's name. */
  away: string | null;
  code: string | null;
}

/** The `?sport=` value that asks for every sport's cells (the "All sports" chip's link). */
export const GALLERY_ALL_SPORTS = "all";
/** The sport the gallery draws when `?sport=` names none that exists: one sport's cells hydrate in ~1 s, the whole page in ~9.5 s. */
export const GALLERY_DEFAULT_SPORT = "badminton";

/** `?sport=` as a list: the known sports named, in the order asked, each once; an unknown key is dropped. Nothing known named
 *  (absent, empty, only unknown keys) is `null`. `known` is the sport registry (`OVERLAY_SPORT_KEYS`), passed in so the parse
 *  holds no list of its own. */
export function parseGallerySports(raw: string | undefined, known: readonly string[]): string[] | null {
  const named = (raw ?? "").split(",").map((k) => k.trim());
  const keep = [...new Set(named.filter((k) => known.includes(k)))];
  return keep.length === 0 ? null : keep;
}

/** The sports the page draws: `all` is every sport (`null`, no filter); a list of known sports is those; anything else (absent,
 *  empty, a typo) is the default sport — never an empty page, and never the whole heavy page by accident. */
export function resolveGallerySports(raw: string | undefined, known: readonly string[]): string[] | null {
  if ((raw ?? "").trim() === GALLERY_ALL_SPORTS) return null;
  return parseGallerySports(raw, known) ?? [GALLERY_DEFAULT_SPORT];
}

const bounded = (v: string | undefined, max: number): string | null => {
  const t = v?.trim();
  return t !== undefined && t.length > 0 && t.length <= max ? t : null;
};

/** A parameter that is not exactly what the mode takes is ignored, never guessed at: the key must be a
 *  `fixture.decidedBy.*` key the locale's dictionary declares; the names and code are trimmed and bounded. */
export function parseGalleryStress(
  query: { decided?: string | undefined; name?: string | undefined; away?: string | undefined; code?: string | undefined },
  ui: Record<string, string>,
): GalleryStress {
  const key = query.decided;
  const decided = key !== undefined && key.startsWith("fixture.decidedBy.") && Object.hasOwn(ui, key) ? key : null;
  return {
    decided,
    name: bounded(query.name, NAME_MAX),
    away: bounded(query.away, NAME_MAX),
    code: bounded(query.code, CODE_MAX),
  };
}

export function stressSides(
  sides: readonly [OverlaySideInput, OverlaySideInput],
  stress: GalleryStress,
): [OverlaySideInput, OverlaySideInput] {
  // Each side its OWN name (fix/overlay-team-code-disambiguation): one `?name=` on both sides drew a fixture between two
  // identically named teams, which no real fixture is, and hid which side's code the Result card's short rung named.
  const one = (s: OverlaySideInput, name: string | null): OverlaySideInput => ({
    ...s,
    ...(name === null ? {} : { name }),
    ...(stress.code === null ? {} : { short: stress.code }),
  });
  return [one(sides[0], stress.name), one(sides[1], stress.away)];
}

/** Every template that names a winner becomes `sentence` (its `{score}` filled with `STRESS_SCORE`); the tie keeps its
 *  own — it names no winner. The renderer is untouched: it still picks a template by the outcome and interpolates the
 *  winner's name, exactly as on a broadcast. */
export function stressTemplates(base: DecidedOutcomeTemplates, sentence: string): DecidedOutcomeTemplates {
  const forced = sentence.replaceAll("{score}", STRESS_SCORE);
  const every = (r: Record<string, string>) => Object.fromEntries(Object.keys(r).map((k) => [k, forced]));
  return {
    ...base,
    plain: forced,
    shootoutPlain: forced,
    byMethod: every(base.byMethod),
    ...(base.tiebreakScored === undefined ? {} : { tiebreakScored: every(base.tiebreakScored) }),
  };
}

/** The football cfg a stressed clock is read under: the engine's default halves, with extra time on so every period a
 *  football match can reach is a reading. */
export const STRESS_MATCH_TIME: MatchTimeCfg = { halves: 2, halfMinutes: 45, extraTime: { enabled: true, halfMinutes: 15 } };
/** An hour into one period: well past any added time a referee plays, and still a bounded string. */
const CLOCK_SECONDS_MAX = 3_600;

export interface StressClock {
  period: string;
  seconds: number;
}

/** `?clock=<period>.<seconds>`: a period `STRESS_MATCH_TIME` reaches and whole seconds within the bound, or nothing. */
export function parseStressClock(raw: string | undefined): StressClock | null {
  const m = /^([A-Z0-9_]+)\.(\d{1,4})$/.exec(raw?.trim() ?? "");
  if (m === null) return null;
  const [, period, digits] = m;
  const seconds = Number(digits);
  return clockPeriodsOf(STRESS_MATCH_TIME).includes(period!) && seconds <= CLOCK_SECONDS_MAX ? { period: period!, seconds } : null;
}

/** The snapshots with football's LIVE sample holding `clock`, paused (so the reading is the same at every frame and on
 *  every reload). Every other sport and state is the same object it was. */
export function stressFootballClock<T extends Record<string, Record<string, OverlayLiveData>>>(
  snapshots: T,
  clock: StressClock | null,
  now: number,
): T {
  const football = snapshots.football;
  if (clock === null || football?.live === undefined) return snapshots;
  const live: OverlayLiveData = {
    ...football.live,
    clock: { phase: clock.period, anchorSeconds: clock.seconds, anchorAtWallMs: now, running: false, matchTime: STRESS_MATCH_TIME },
  };
  return { ...snapshots, football: { ...football, live } };
}



/** A day: a sanity bound on `?elapsed=`, not the timer's own cap (`MATCH_ELAPSED_CAP_MS`, which the timer applies). */
const ELAPSED_SECONDS_MAX = 86_400;

/** `?elapsed=<seconds>`: whole seconds within the bound, or nothing. */
export function parseStressElapsed(raw: string | undefined): number | null {
  const m = /^(\d{1,6})$/.exec(raw?.trim() ?? "");
  if (m === null) return null;
  const seconds = Number(m[1]);
  return seconds <= ELAPSED_SECONDS_MAX ? seconds : null;
}

/** The snapshots with every sport's every sample started `seconds` before `now`. The timer's own gate
 *  (`matchElapsedShown`) still decides where it is drawn: in play, and a sport without a clock of its own. */
export function stressMatchStart<T extends Record<string, Record<string, OverlayLiveData>>>(
  snapshots: T,
  seconds: number | null,
  now: number,
): T {
  if (seconds === null) return snapshots;
  const matchStartedAtMs = now - seconds * 1000;
  return Object.fromEntries(
    Object.entries(snapshots).map(([sport, states]) => [
      sport,
      Object.fromEntries(Object.entries(states).map(([state, snap]) => [state, { ...snap, matchStartedAtMs }])),
    ]),
  ) as T;
}
