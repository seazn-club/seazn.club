// The generic court board (hall TV Task 4; spec §5.2): "the court is the stage". The playing surface is drawn, each side's figure
// sits in the half it plays from in Archivo's condensed black, the names are plates above in the same family at normal width, and
// one signal colour (the sport's LED) means live or serving. It is what an unknown sport and every sport without a design of its
// own draws, and the screens a sport's design reuses for everything but its live board.
//
// NOT a `"use client"` module, and hookless: a design only draws its frame (the import boundary and the contract hold both).
import type { ReactElement } from "react";
import { ScoringQr } from "../shared/scoring-qr";
import { sideTonesOf } from "../shared/side-tones";
import type { TvFrame } from "../types";
import { CourtGlyph } from "./court-glyph";
import { Chrome, Half, Levels, Plate, drawnState, qrOf } from "./parts";
import { BoardRoot, StandingsScreen, UnavailableScreen, UpNextScreen } from "./screens";

export function GenericBoard({ frame }: { frame: TvFrame }): ReactElement {
  const drawn = drawnState(frame);
  const qr = qrOf(frame);
  if (drawn === "unavailable") return <UnavailableScreen frame={frame} />;
  if (drawn === "standings") return <StandingsScreen frame={frame} />;
  const match = frame.match;
  if (drawn === "upnext" || match === null) return <UpNextScreen frame={frame} qr={qr} />;
  const tones = sideTonesOf(frame.sportKey);
  return (
    <BoardRoot frame={frame} drawn="live" qr={qr}>
      <Chrome frame={frame} drawn="live" />
      <Plate side={match.sides[0]} i={0} tone={tones[0]} />
      <Plate side={match.sides[1]} i={1} tone={tones[1]} />
      <CourtGlyph className="tv-court" />
      <Half i={0} match={match} frame={frame} />
      <Half i={1} match={match} frame={frame} />
      <Levels match={match} frame={frame} />
      {qr !== null ? <ScoringQr url={qr} labels={frame.labels} /> : null}
    </BoardRoot>
  );
}
