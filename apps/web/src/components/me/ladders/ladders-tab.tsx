"use client";
// /me's Ladders tab (W7b PR 2, owner's option A): every ladder the player is on, at every club, what waits on them, and who they may challenge.
// Mounted only for somebody who is on one. The page hands it `myLadders`; every write, refused or not, asks the page for it again, and until that
// arrives every button is off.
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useNow } from "@/components/public-site/match-centre/use-now";
import type { Dict } from "@/lib/i18n-constants";
import type { MyLadder } from "@/server/usecases/ladder-selfserve";
import { LadderCard, type Write } from "./ladder-card";

/** A play date passes at midnight: a minute is as fresh as the card has to be. */
const NOW_TICK_MS = 60_000;

export function LaddersTab({ ladders, publicWords, readOnly }: {
  ladders: readonly MyLadder[];
  /** The public dictionary's `LAST_RESULT_WORDS`. */
  publicWords: Dict;
  /** A staff member looking at somebody's page. */
  readOnly: boolean;
}) {
  const router = useRouter();
  const now = useNow(NOW_TICK_MS);
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const inFlight = useRef(false);

  const write: Write = async (send) => {
    if (inFlight.current) return new Error("another answer is being sent");
    inFlight.current = true;
    setSaving(true);
    try {
      await send();
      return null;
    } catch (err) {
      return err;
    } finally {
      inFlight.current = false;
      setSaving(false);
      startRefresh(() => router.refresh());
    }
  };

  return (
    <div className="mb-8 space-y-4">
      {ladders.map((ladder, i) => (
        <LadderCard
          key={ladder.stage_id}
          ladder={ladder}
          short={i > 0 && ladder.challenges.length === 0}
          publicWords={publicWords}
          now={now}
          busy={saving || refreshing}
          readOnly={readOnly}
          write={write}
        />
      ))}
    </div>
  );
}
