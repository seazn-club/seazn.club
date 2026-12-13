// A finished division's champion: one name on a plate, or both joint winners as equals.
import type { ReactElement } from "react";
import { SideName, widthStyle } from "../designs/shared/side-name";
import { nameEm } from "../designs/shared/names";
import type { ChannelWords, DivisionCrown } from "./types";

export function ChampionScene({ crown, divisionName, words }: { crown: DivisionCrown; divisionName: string; words: ChannelWords }): ReactElement {
  const names = crown.kind === "joint" ? crown.names : [crown.name];
  // Joint winners share one size: neither is drawn the bigger.
  const em = Math.max(...names.map(nameEm));
  return (
    <section className="tvc-champion" data-testid="tvc-champion" data-joint={crown.kind === "joint" ? "true" : undefined}>
      <p className="tvc-champion-division">{divisionName}</p>
      <h2 className="tvc-champion-word">{crown.kind === "joint" ? words.jointWinners : words.champion}</h2>
      {names.map((name, i) => (
        <div key={i} className="tvc-champion-name" data-testid="tvc-champion-name">
          <SideName name={name} className="tvc-name" style={widthStyle(em)} />
        </div>
      ))}
    </section>
  );
}
