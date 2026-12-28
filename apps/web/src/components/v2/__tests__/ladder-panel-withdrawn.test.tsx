// A player who has left a ladder is on no rung, so no picker offers them: they stand in a list of their own, with the way back.
// Sport: not applicable, a ladder's rungs are the same in all of them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { ConfirmProvider } from "@/components/ui/confirm-provider";
import { LadderPanel } from "@/components/v2/ladder-panel";
import { ladder, words } from "./_ladder-fixture";

describe("LadderPanel: a player who has left", () => {
  // The day they left says its year when that is not this one.
  beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T12:00:00Z") }));
  afterEach(() => void vi.useRealTimers());

  it("is offered by no picker, and is listed with the day they left and the way back", () => {
    const html = renderToStaticMarkup(
      <ConfirmProvider>
        <LadderPanel stageId="s1" stageName="Club ladder" view={ladder()} queue={[]} matchHref={{}} publicWords={{}} draws locale="en" tz="Europe/London" canEdit viewerPlan="community" />
      </ConfirmProvider>,
    );
    const offered = [...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
    expect(offered).toEqual(["kai", "ana", "zed", "tom", "bea", "lou"]);
    expect(words(html)).toContain("Left the ladder Gil Withdrawn Left on 15 Dec. Their results stay. Put back on the bottom rung");
  });
});
