// The staff TV design gallery's view (hall TV court screens, Task 11): two rows of chips (the sport, the screen) and ONE design, the
// selected sport's, as its court board and its wall cell. Chips are plain links, so the page holds no client state and renders no
// design but the one asked for. Staff-only and desktop-only (the `/admin` exemption).
import Link from "@/components/ui/console-link";
import "@/components/tv/core/design-sheets";
import { tvFace } from "@/components/tv/core/tv-face";
import { designFor } from "@/components/tv/designs";
import { TV_STATES, type TvFrame, type TvState } from "@/components/tv/designs/types";
import { t } from "@/lib/i18n-runtime";

const STATE_LABEL: Readonly<Record<TvState, string>> = {
  live: "admin.tvGallery.state.live",
  upnext: "admin.tvGallery.state.upnext",
  standings: "admin.tvGallery.state.standings",
  unavailable: "admin.tvGallery.state.unavailable",
};

const chip = (active: boolean) =>
  `rounded-full border px-3 py-1 ${
    active ? "border-purple-400 bg-purple-900/60 text-white" : "border-slate-700 text-slate-300 hover:border-slate-500 hover:text-white"
  }`;

export interface TvGalleryProps {
  sports: readonly string[];
  sport: string;
  state: TvState;
  frame: TvFrame;
  ui: Record<string, string>;
}

export function TvGallery({ sports, sport, state, frame, ui }: TvGalleryProps) {
  const href = (s: string, st: TvState) => `/admin/tv-gallery?sport=${s}&state=${st}`;
  const { Board, WallCell } = designFor(frame.sportKey);
  const row = (label: string, chips: readonly { key: string; text: string; to: string; active: boolean }[]) => (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="w-16 text-slate-400">{label}</span>
      {chips.map((c) => (
        <Link key={c.key} href={c.to} data-chip={c.key} className={chip(c.active)} aria-current={c.active ? "page" : undefined}>
          {c.text}
        </Link>
      ))}
    </div>
  );
  return (
    <div className={`${tvFace.variable} space-y-5`}>
      <header className="space-y-3">
        <h1 className="text-xl font-bold text-white">{t(ui, "admin.tvGallery.title")}</h1>
        {row(
          t(ui, "admin.tvGallery.sport"),
          sports.map((s) => ({ key: `sport-${s}`, text: t(ui, `sport.${s}`), to: href(s, state), active: s === sport })),
        )}
        {row(
          t(ui, "admin.tvGallery.screen"),
          TV_STATES.map((st) => ({ key: `state-${st}`, text: t(ui, STATE_LABEL[st]), to: href(sport, st), active: st === state })),
        )}
      </header>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-300">{t(ui, "admin.tvGallery.board")}</h2>
        <div className="w-full max-w-[1120px]">
          <Board frame={frame} />
        </div>
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-300">{t(ui, "admin.tvGallery.wallCell")}</h2>
        {/* A cell fills the track its wall gives it: about one of nine on a 1920 by 1080 wall. */}
        <div className="h-[300px] w-[612px]">
          <WallCell frame={frame} />
        </div>
      </section>
    </div>
  );
}
