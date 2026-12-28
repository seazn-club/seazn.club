"use client";
// A quick match's video, as its two pages play it: the camera card (`stream-card.tsx`) and the watch link (`watch-view.tsx`). The player is the
// public match page's own (`SeaznVideoIsland`), reading the quick match's route on its own schedule, so there is one player and one way it
// behaves here. A plain function, not a component: the caller's own tree holds it.
import dynamic from "next/dynamic";
import { Component, type ReactNode } from "react";
import type { SeaznVideoEndpoint } from "@/components/public-site/match-centre/seazn-video-island";
import type { SeaznVideoLabels } from "@/components/public-site/match-centre/seazn-video-labels";
import { streamFrame } from "./stream-frame";

// The player is code a page with no video should not load.
const SeaznVideoIsland = dynamic(() => import("@/components/public-site/match-centre/seazn-video-island").then((m) => m.SeaznVideoIsland), {
  ssr: false,
  loading: () => <div aria-hidden="true" className="aspect-video w-full rounded-xl bg-black/40" />,
});

/** The player's own error boundary: a script that does not load (a page left open over a release) throws as it renders, and would take the
 *  whole page, Score button included, with it. */
class PlayerBoundary extends Component<{ failed: string; children: ReactNode }, { broke: boolean }> {
  override state = { broke: false };

  static getDerivedStateFromError(): { broke: boolean } {
    return { broke: true };
  }

  override render() {
    return this.state.broke ? streamFrame(null, this.props.failed) : this.props.children;
  }
}

export function streamPlayer({ fixtureId, endpoint, labels, live, waitUntil }: {
  fixtureId: string;
  endpoint: SeaznVideoEndpoint;
  labels: SeaznVideoLabels;
  /** The match is on air. */
  live: boolean;
  /** Its replay is on its way: until when (ISO) the player waits for it. Null: nothing is coming. */
  waitUntil: string | null;
}): ReactNode {
  return (
    // The island draws its own rule and margin above itself for the match page's column; here it opens the card.
    <div key={fixtureId} data-testid="qm-stream-player" className="min-w-0 [&>section]:mt-0 [&>section]:border-t-0 [&>section]:pt-0">
      <PlayerBoundary failed={labels.unavailable}>
        {/* `activeUntil` also starts the player's read loop again as the wait begins and ends, so the replay plays as soon as the page knows
            of it, not at the player's own next look. */}
        <SeaznVideoIsland
          fixtureId={fixtureId}
          endpoint={endpoint}
          labels={labels}
          reserve
          liveExpected={live}
          holdUntil={waitUntil}
          activeUntil={waitUntil}
          cfPlayer
          startOnNewest
        />
      </PlayerBoundary>
    </div>
  );
}
