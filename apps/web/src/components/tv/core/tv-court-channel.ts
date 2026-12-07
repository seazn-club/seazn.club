// A court's channel (hall TV court screens, Task 6a, controller ruling R1): the fixture on the court AND the divisions it plays. The
// fixture channel carries the live score; the division channel carries a RESCHEDULE (a match moved onto or off the court is a
// `schedule_changed` on its division, which the fixture channel never hears), so a court that listened to the fixture alone would
// keep showing a stale "up next" until its next poll, and a push org has none. Built from the two connectors the hook already has:
// `fixture` (the overlay's channel connector) and `divisions` (`tv-division-channel.ts`), so each keeps its own token and renewal.
//
// It speaks the same four words as a single channel, so the hook has one vocabulary:
//   changed   either channel heard a change: read again (a score change on the court's own fixture is heard by both: two nudges
//             make two reads at most, one after the other, never two at once);
//   joined    BOTH channels are up. A court heard on one channel only would freeze on whatever the other carries, so it is not
//             "joined", and the hook polls until both are;
//   left      it was up and either went down;
//   heard     a heartbeat reply on either, while both are up.
// It REJECTS when either connect does (the door refused: a private competition, a quick match, an org without `realtime`), letting go
// of the one that did connect, so the hook polls: push is a courtesy, never a precondition.
import type { TvChannelEvents, TvConnect } from "./tv-transport";

export function createTvCourtConnector(deps: { fixture: TvConnect; divisions: TvConnect }): TvConnect {
  return async (target, on, signal) => {
    if (target.kind !== "court") throw new Error("tv: not a court target");
    let live = true;
    let joined = false;
    const up = { fixture: false, divisions: false };
    const settle = () => {
      if (!live) return;
      const all = up.fixture && up.divisions;
      if (all === joined) return;
      joined = all;
      if (all) on.joined();
      else on.left();
    };
    const part = (which: keyof typeof up): TvChannelEvents => ({
      changed: () => {
        if (live) on.changed();
      },
      heard: () => {
        if (live && joined) on.heard();
      },
      joined: () => {
        up[which] = true;
        settle();
      },
      left: () => {
        up[which] = false;
        settle();
      },
    });
    const closeAll = (closers: readonly (() => void)[]) => {
      for (const close of closers) {
        try {
          close();
        } catch {
          // Closing a channel nobody waits for is not a failure of anything; the others still close.
        }
      }
    };

    const [fixture, divisions] = await Promise.allSettled([
      deps.fixture({ kind: "fixture", fixtureId: target.fixtureId }, part("fixture"), signal),
      deps.divisions({ kind: "divisions", competitionId: target.competitionId, divisionIds: target.divisionIds }, part("divisions"), signal),
    ]);
    const closers = [fixture, divisions].flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    if (fixture.status === "rejected" || divisions.status === "rejected") {
      live = false;
      closeAll(closers);
      throw fixture.status === "rejected" ? fixture.reason : (divisions as PromiseRejectedResult).reason;
    }
    return () => {
      live = false;
      closeAll(closers);
    };
  };
}
