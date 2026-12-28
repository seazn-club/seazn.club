// The clocks of walkthrough/quick-match-stream.spec.ts, as a function of the fake's connect delay (AGENTS.md class 20): every wait is DERIVED
// from the constant that sets its pace. Out of the spec, like seazn-hosted-clock.ts, so the CI wiring test
// (src/lib/__tests__/e2e-ci-wiring.test.ts) can hold e2e-seazn's `timeout-minutes` to them.
import { HOLD_MS as PAD_HOLD_MS } from "../../src/components/v2/scorepad/queue";
import { SEAZN_VIDEO_POLL_FLOOR_MS } from "../../src/components/public-site/match-centre/seazn-video-schedule";
import { DOOR_TIMEOUT_MS } from "../../src/lib/quick-match-stream-client";
import { UNANSWERED_START_MS, WATCH_POLL_MS } from "../../src/lib/quick-match-stream-view";
import { NAV_MS } from "./seazn-hosted-clock";
import { POLL_WAIT_MS, liveWaitMs, poolBudget } from "./stream-slot-pool";

/** What a page that only watches learns on its next look. The watch link's page keeps the same pace (`watchPollMs`) until it has shown
 *  nothing new for ten minutes. */
export const WATCH_MS = WATCH_POLL_MS + 5_000;

/** The seven widths of e2e/mobile, one short case each (mobile/quick-match-stream.spec.ts): the set-up form, the card, the folded card's
 *  reload, the code, the phone, two more looks of the card's own, and what a tap learns; then the watch link's page, its next look, and a
 *  link that opens nothing. */
export const CARD_WIDTHS = 7;
export const CARD_CASE_MS = 5 * NAV_MS + 9 * POLL_WAIT_MS + WATCH_MS;

export interface QuickMatchStreamClock {
  /** One server round trip, one of the card's own polls, or a phone's beat reaching it. */
  CALL_MS: number;
  /** Go live until the card shows it on air. */
  LIVE_WAIT_MS: number;
  /** What a page that only watches learns on its next look. */
  WATCH_MS: number;
  /** The player's next look at the video route. */
  PLAYER_MS: number;
  /** A Stop until the session is over. */
  END_MS: number;
  /** A Go live until the browser gives up on its answer, and says so. */
  DOOR_MS: number;
  /** Until a Go live nobody answered has turned up. */
  UNANSWERED_MS: number;
  /** The longest any test here holds a key of the stream-slot pool. */
  POOL_HOLD_MS: number;
  /** The three tests' own timeouts, each with its waits for the pool in it. */
  JOURNEY_MS: number;
  SLOW_ANSWER_MS: number;
  STAFF_MS: number;
  /** One attempt at the whole file with no wait for the pool. Such a wait passes only while another test holds the pool, and that test's own
   *  time is already in the job's sum. */
  WORK_MS: number;
}

export function quickMatchStreamClock(fakeConnectMs: number): QuickMatchStreamClock {
  const CALL_MS = POLL_WAIT_MS;
  const LIVE_WAIT_MS = liveWaitMs(fakeConnectMs);
  const PLAYER_MS = SEAZN_VIDEO_POLL_FLOOR_MS + 15_000;
  const END_MS = 3 * POLL_WAIT_MS;
  const SLOT_MS = poolBudget(fakeConnectMs).slotWaitMs;

  /** A quick match through the setup form, its code asked for, and a phone paired. */
  const PAIRED_MS = 2 * NAV_MS + 3 * CALL_MS;
  const ON_AIR_MS = CALL_MS + LIVE_WAIT_MS;
  const STOP_MS = 2 * CALL_MS + END_MS;
  const TEARDOWN_MS = 2 * CALL_MS + END_MS;

  // The journey's two holds. 1: on air; the watcher's page, and the friend's learning it meanwhile; the players; the trip to the pad (three
  // page loads and one point, held and sent); back on the card, and two of its looks; the Stop; the others learning it; the recording. 2: two
  // more streams, the first replay on the player after each.
  const HOLD_1_MS = ON_AIR_MS + Math.max(WATCH_MS, NAV_MS) + PLAYER_MS + 3 * NAV_MS + PAD_HOLD_MS + CALL_MS + 3 * CALL_MS + STOP_MS + WATCH_MS + CALL_MS;
  const HOLD_2_MS = 2 * (CALL_MS + ON_AIR_MS + STOP_MS + PLAYER_MS);
  // The start held back past the browser's limit, let go and answered, found, on air, and stopped.
  const SLOW_HOLD_MS = DOOR_TIMEOUT_MS + 2 * CALL_MS + UNANSWERED_START_MS + ON_AIR_MS + STOP_MS;
  // The viewer's page, the staff sign-in, the two staff pages, the delete and its stream's end, the viewer learning it, and the two dead links.
  const STAFF_HOLD_MS = ON_AIR_MS + 6 * NAV_MS + 3 * CALL_MS + WATCH_MS;

  // Before the holds, the video link: shared, opened, and read as the server sends it. Between them, every page turning to the replay, and the
  // watcher folding it away over a reload; after them, the last replay, a fresh page and the club wizard.
  const SHARED_MS = 2 * CALL_MS + NAV_MS;
  const FOLD_MS = NAV_MS + PLAYER_MS;
  const JOURNEY_WORK_MS = PAIRED_MS + SHARED_MS + HOLD_1_MS + PLAYER_MS + WATCH_MS + FOLD_MS + HOLD_2_MS + CALL_MS + WATCH_MS + 2 * NAV_MS + TEARDOWN_MS;
  const SLOW_WORK_MS = PAIRED_MS + SLOW_HOLD_MS + TEARDOWN_MS;
  const STAFF_WORK_MS = PAIRED_MS + STAFF_HOLD_MS + TEARDOWN_MS;
  return {
    CALL_MS, LIVE_WAIT_MS, WATCH_MS, PLAYER_MS, END_MS,
    DOOR_MS: DOOR_TIMEOUT_MS + CALL_MS,
    UNANSWERED_MS: UNANSWERED_START_MS,
    POOL_HOLD_MS: Math.max(HOLD_1_MS, HOLD_2_MS, SLOW_HOLD_MS, STAFF_HOLD_MS) + TEARDOWN_MS,
    JOURNEY_MS: 2 * SLOT_MS + JOURNEY_WORK_MS,
    SLOW_ANSWER_MS: SLOT_MS + SLOW_WORK_MS,
    STAFF_MS: SLOT_MS + STAFF_WORK_MS,
    WORK_MS: JOURNEY_WORK_MS + SLOW_WORK_MS + STAFF_WORK_MS,
  };
}
