"use client";
// The Streaming page's "Score on stream" section (Seazn-hosted video, Phase 4, Task 38; per-sport overlay T7, R26 and R27).
// It used to set the club's DEFAULT score style and timing, which a match could override. A sport has one design now (R1) and
// the timing's controls are gone (R27), so there is nothing left to set or to scope: the section is the heading, one line, the
// sport switch and the Overlay preview card on a SAMPLE match with SAMPLE sponsors — a made-up pairing and four made-up
// sponsors, which the one footer line says (`streaming.club.preview.sample`). The card has no control a viewer must not press,
// so an owner, an admin and a viewer see the same one.
//
// The previews are the overlay's own render of the club's OWN sports (server/stream-club-score.ts), switched by a sport chip row
// when the club has more than one; a club with none gets one generic preview. No request is made here and no sponsor row read.
import { useState } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import type { OverlaySideInput } from "@/lib/overlay-model";
import type { SponsorCard } from "@/lib/sponsor-plan";
import { OverlayPreviewCard, SampleNote, type OverlayPreviewStates } from "./overlay-preview-card";

export function StreamClubScore(p: {
  /** The club's own sports to preview, by name; one entry draws no switch (server/stream-club-score.ts). */
  sports: { key: string; name: string }[];
  /** Each sport's three states (warming, live, ended), keyed by sport key. */
  snapshots: Record<string, OverlayPreviewStates>;
  sides: [OverlaySideInput, OverlaySideInput];
  /** The sample sponsors the Break and the lockup draw (`CLUB_PREVIEW_SPONSORS`): made up, never the club's own. */
  sponsors: readonly SponsorCard[];
  /** The `overlay.*` slice of the public dictionary (lib/overlay-dict.ts). */
  overlayDict: Record<string, string>;
}) {
  const msg = useMsg();
  const [sportKey, setSportKey] = useState(p.sports[0]!.key);
  // The sport the previews draw: the chosen chip, or — if the list moved under it — the first.
  const previewSport = p.sports.some((s) => s.key === sportKey) ? sportKey : p.sports[0]!.key;
  const headingId = "club-score-heading";
  return (
    <section data-testid="club-score" aria-labelledby={headingId} className="space-y-4 pt-4">
      <div>
        <h2 id={headingId} className="flex items-center gap-3 text-sm font-semibold text-slate-700 after:h-px after:flex-1 after:bg-slate-200 after:content-['']">
          {msg("streaming.club.heading")}
        </h2>
        <p className="mt-1 text-sm text-slate-500">{msg("streaming.club.sub")}</p>
      </div>
      <div className="card min-w-0 space-y-4 p-4 md:p-5">
        {p.sports.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1 md:flex-row md:items-center md:gap-3">
            <span id="club-score-sports-label" className="text-xs text-slate-600">{msg("streaming.club.previewAs")}</span>
            <div role="radiogroup" aria-labelledby="club-score-sports-label" data-testid="club-score-sports" className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 md:w-fit">
              {p.sports.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  role="radio"
                  aria-checked={previewSport === s.key}
                  data-testid={`club-score-sport-${s.key}`}
                  onClick={() => setSportKey(s.key)}
                  className={`min-h-11 min-w-11 rounded-md px-3 text-xs font-medium leading-tight md:min-h-9 ${
                    previewSport === s.key ? "bg-white text-purple-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {s.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <OverlayPreviewCard
          // A new card per sport: the chip the organiser was on does not follow them to a design that draws it differently.
          key={previewSport}
          sportKey={previewSport}
          states={p.snapshots[previewSport]!}
          sides={p.sides}
          startLabel={null}
          dict={p.overlayDict}
          sponsors={p.sponsors}
          host="phone"
          idPrefix="club-score"
          footer={<SampleNote />}
        />
      </div>
    </section>
  );
}
