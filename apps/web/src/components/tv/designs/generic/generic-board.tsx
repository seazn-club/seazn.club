// The generic court board (hall TV Task 4; spec §5.2): "the court is the stage". The playing surface is drawn, each side's figure
// sits in the half it plays from in Archivo's condensed black, the names are plates above in the same family at normal width, and
// one signal colour (the sport's LED) means live or serving. It is what an unknown sport and every sport without a design of its
// own draws, and the screens a sport's design reuses for everything but its live board.
//
// `CourtBoard` is the ONE composition (Task 5): a sport's design is this board with its own surface (`Court`) and, where its dot rests
// by a rule of the sport, its own place for the dot (`dotAt`) and, where its pill lists the games played, `history` (Task 6b: badminton).
// Nothing else of a sport's board is forked.
//
// NOT a `"use client"` module, and hookless: a design only draws its frame (the import boundary and the contract hold both).
import type { ReactElement } from "react";
import { nameEm } from "../shared/names";
import { ScoringQr } from "../shared/scoring-qr";
import { sideTonesOf } from "../shared/side-tones";
import type { TvFrame } from "../types";
import { CourtGlyph, type CourtDrawing } from "./court-glyph";
import { Chrome, Half, Levels, Plate, drawnState, qrOf } from "./parts";
import { BoardRoot, StandingsScreen, UnavailableScreen, UpNextScreen } from "./screens";

export function CourtBoard({ frame, Court, dotAt, history }: { frame: TvFrame; Court: CourtDrawing; dotAt?: string; history?: boolean }): ReactElement {
  const drawn = drawnState(frame);
  const qr = qrOf(frame);
  if (drawn === "unavailable") return <UnavailableScreen frame={frame} />;
  if (drawn === "standings") return <StandingsScreen frame={frame} Court={Court} />;
  const match = frame.match;
  if (drawn === "upnext" || match === null) return <UpNextScreen frame={frame} qr={qr} Court={Court} />;
  const tones = sideTonesOf(frame.sportKey);
  const widest = Math.max(...match.sides.map((side) => nameEm(side.name)));
  return (
    <BoardRoot frame={frame} drawn="live" qr={qr}>
      <Chrome frame={frame} drawn="live" />
      <Plate side={match.sides[0]} i={0} tone={tones[0]} em={widest} />
      <Plate side={match.sides[1]} i={1} tone={tones[1]} em={widest} />
      <Court className="tv-court" />
      <Half i={0} match={match} frame={frame} dotAt={dotAt} />
      <Half i={1} match={match} frame={frame} dotAt={dotAt} />
      <Levels match={match} frame={frame} history={history} />
      <ScoringQr url={qr} labels={frame.labels} />
    </BoardRoot>
  );
}

// Called, not mounted: the contract test calls a design's Board as a plain function to prove it hookless (React throws on a hook
// outside a render), and a mounted element would hide the composition from that check.
export function GenericBoard({ frame }: { frame: TvFrame }): ReactElement {
  return CourtBoard({ frame, Court: CourtGlyph });
}
