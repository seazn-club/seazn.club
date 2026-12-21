import type {
  AmericanoDrawResult,
  BracketDrawFixture,
  BracketDrawResult,
  RoundRobinDrawResult,
  SwissDrawResult,
} from "@/lib/marketing/tool-draw-types";
import type {
  AmericanoToolLabels,
  BracketToolLabels,
  RoundRobinToolLabels,
  SwissToolLabels,
} from "./tool-labels";

function fillVars(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}

/** The sheet's short match number ("M7"), shown on the card and repeated wherever a later slot waits on that match. */
export function bracketMatchTag(matchNo: number | undefined, labels: BracketToolLabels): string {
  return matchNo === undefined ? "" : fillVars(labels.matchTag, { n: matchNo });
}

/** One bracket slot, worded the same on screen, in print and in the copied text. */
export function bracketSlotLabel(
  name: string | null,
  from: { fixtureId: string; side: "winner" | "loser" } | undefined,
  isByeAward: boolean,
  matchNoById: ReadonlyMap<string, number | undefined>,
  labels: BracketToolLabels,
): { text: string; muted: boolean } {
  if (name) return { text: name, muted: false };
  if (isByeAward) return { text: labels.byeLabel, muted: true };
  if (from) {
    const tpl = from.side === "winner" ? labels.winnerOfLabel : labels.loserOfLabel;
    return { text: fillVars(tpl, { id: bracketMatchTag(matchNoById.get(from.fixtureId), labels) }), muted: true };
  }
  return { text: labels.tbdLabel, muted: true };
}

function formatFixtureLine(
  f: BracketDrawFixture,
  seedById: Map<string, number>,
  matchNoById: ReadonlyMap<string, number | undefined>,
  labels: BracketToolLabels,
): string {
  const isBye = f.awardName !== undefined;
  const homeName = bracketSlotLabel(f.homeName, f.homeFrom, isBye && !f.homeName, matchNoById, labels).text;
  const awayName = bracketSlotLabel(f.awayName, f.awayFrom, isBye && !f.awayName, matchNoById, labels).text;
  const hs = f.homeId ? seedById.get(f.homeId) : undefined;
  const as = f.awayId ? seedById.get(f.awayId) : undefined;
  const home = hs !== undefined ? `#${hs} ${homeName}` : homeName;
  const away = as !== undefined ? `#${as} ${awayName}` : awayName;
  return isBye ? `- ${home} (${labels.byeLabel})` : `- ${bracketMatchTag(f.matchNo, labels)}: ${home} vs ${away}`;
}

export function formatBracketCopy(
  draw: BracketDrawResult,
  heading: string,
  meta: string,
  labels: BracketToolLabels,
): string {
  const seedById = new Map(draw.entrants.map((e) => [e.id, e.seed]));
  const matchNoById = new Map(draw.fixtures.map((f) => [f.id, f.matchNo]));
  const lines = [`${heading} (${meta})`];
  const groups = new Map<string, BracketDrawFixture[]>();
  for (const f of draw.fixtures) {
    if (f.phantom) continue;
    const roundLabel = fillVars(labels.roundPrefix, { n: f.roundNo });
    const key = draw.variant === "double" ? `${f.bracket ?? labels.gfTitle} · ${roundLabel}` : roundLabel;
    const list = groups.get(key) ?? [];
    list.push(f);
    groups.set(key, list);
  }
  for (const [label, fixtures] of groups) {
    lines.push("", label);
    for (const f of fixtures) lines.push(formatFixtureLine(f, seedById, matchNoById, labels));
  }
  return lines.join("\n");
}

export function formatRoundRobinCopy(
  draw: RoundRobinDrawResult,
  heading: string,
  meta: string,
  labels: RoundRobinToolLabels,
): string {
  const lines = [`${heading} (${meta})`];
  if (draw.knockoutPreview) {
    lines.push(
      fillVars(labels.koPreviewLine, {
        qualified: draw.knockoutPreview.qualifiedCount,
        matches: draw.knockoutPreview.bracketMatches,
      }),
    );
  }
  for (const group of draw.groups) {
    if (draw.groups.length > 1) {
      lines.push("", fillVars(labels.groupPrefix, { key: group.key }));
    }
    for (const round of group.rounds) {
      const roundHeader = `${draw.legs > 1 ? `${fillVars(labels.legPrefix, { leg: round.leg })} · ` : ""}${fillVars(labels.roundPrefix, { n: round.roundNo })}`;
      lines.push("", roundHeader);
      for (const m of round.matches) {
        lines.push(`- ${m.homeName} vs ${m.awayName}`);
      }
      if (round.byeName) lines.push(`  (${labels.byeLabel}: ${round.byeName})`);
    }
  }
  return lines.join("\n");
}

export function formatSwissCopy(
  draw: SwissDrawResult,
  heading: string,
  meta: string,
  labels: SwissToolLabels,
): string {
  const lines = [`${heading} (${meta})`, ""];
  for (const p of draw.pairings) {
    const white = draw.roundNo === 2 ? `${p.whiteName} (${p.whiteScore})` : p.whiteName;
    const black = draw.roundNo === 2 ? `${p.blackName} (${p.blackScore})` : p.blackName;
    lines.push(`${labels.boardCol} ${p.board}: ${white} vs ${black}`);
  }
  if (draw.byeName) {
    lines.push("", fillVars(labels.byeNote, { name: draw.byeName }));
  }
  return lines.join("\n");
}

export function formatAmericanoCopy(
  draw: AmericanoDrawResult,
  heading: string,
  meta: string,
  labels: AmericanoToolLabels,
): string {
  const lines = [`${heading} (${meta})`];
  for (const r of draw.rounds) {
    lines.push("", fillVars(labels.roundPrefix, { n: r.roundNo }));
    for (const m of r.matches) {
      const court = fillVars(labels.courtPrefix, { n: m.court });
      lines.push(`- ${court}: ${m.team1[0]} & ${m.team1[1]} vs ${m.team2[0]} & ${m.team2[1]}`);
    }
    if (r.byes.length > 0) {
      lines.push(`  (${fillVars(labels.sitOutNote, { names: r.byes.join(", ") })})`);
    }
  }
  return lines.join("\n");
}
