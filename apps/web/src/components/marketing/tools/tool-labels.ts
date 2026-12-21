import { t } from "@/lib/i18n";
import type { Dict } from "@/lib/i18n-constants";
import type { ToolDictKey } from "@/lib/marketing/tool-pages";

export interface ToolShellLabels {
  stepControls: string;
  stepDraw: string;
  eventTitleLabel: string;
  eventTitlePlaceholder: string;
  entrantsLabel: string;
  entrantsHint: string;
  presetPrefix: string;
  teamPrefix: string;
  playerPrefix: string;
  generate: string;
  generating: string;
  shuffle: string;
  print: string;
  copy: string;
  copied: string;
  runLive: string;
  printFooter: string;
  minError: string;
  networkError: string;
  teamsCount: string;
  matchesCount: string;
  roundsCount: string;
  byeLabel: string;
  tbdLabel: string;
  winnerOfLabel: string;
  loserOfLabel: string;
}

export interface BracketToolLabels extends ToolShellLabels {
  variantLabel: string;
  singleLabel: string;
  doubleLabel: string;
  thirdPlaceLabel: string;
  bracketResetLabel: string;
  matchTag: string;
  roundPrefix: string;
  wbTitle: string;
  lbTitle: string;
  gfTitle: string;
  scrollAria: string;
}

export interface RoundRobinToolLabels extends ToolShellLabels {
  variantLabel: string;
  leagueLabel: string;
  groupsKoLabel: string;
  legsLabel: string;
  oneLegLabel: string;
  twoLegsLabel: string;
  groupPrefix: string;
  roundPrefix: string;
  legPrefix: string;
  koPreviewLine: string;
  groupsMinError: string;
}

export interface SwissToolLabels extends ToolShellLabels {
  pairingLabel: string;
  foldLabel: string;
  adjacentLabel: string;
  roundLabel: string;
  round1Label: string;
  round2Label: string;
  boardCol: string;
  whiteCol: string;
  blackCol: string;
  r1ResultCol: string;
  whiteWin: string;
  drawLabel: string;
  blackWin: string;
  byeNote: string;
  scrollAria: string;
}

export interface AmericanoToolLabels extends ToolShellLabels {
  modeLabel: string;
  americanoLabel: string;
  mexicanoLabel: string;
  courtsLabel: string;
  roundsLabel: string;
  courtPrefix: string;
  roundPrefix: string;
  sitOutNote: string;
  mexicanoNote: string;
  minPlayersError: string;
  entrantsHint32: string;
}

function commonLabels(d: Dict, host: string): ToolShellLabels {
  const m = (k: string, vars?: Record<string, string | number>) => t(d, `tool.common.${k}`, vars);
  return {
    stepControls: m("stepControls"),
    stepDraw: m("stepDraw"),
    eventTitleLabel: m("eventTitleLabel"),
    eventTitlePlaceholder: m("eventTitlePlaceholder"),
    entrantsLabel: m("entrantsLabel"),
    entrantsHint: m("entrantsHint"),
    presetPrefix: m("presetPrefix"),
    teamPrefix: m("teamPrefix"),
    playerPrefix: m("playerPrefix"),
    generate: m("generate"),
    generating: m("generating"),
    shuffle: m("shuffle"),
    print: m("print"),
    copy: m("copy"),
    copied: m("copied"),
    runLive: m("runLive"),
    printFooter: m("printFooter", { host }),
    minError: m("minError"),
    networkError: m("networkError"),
    teamsCount: m("teamsCount"),
    matchesCount: m("matchesCount"),
    roundsCount: m("roundsCount"),
    byeLabel: m("byeLabel"),
    tbdLabel: m("tbdLabel"),
    winnerOfLabel: m("winnerOfLabel"),
    loserOfLabel: m("loserOfLabel"),
  };
}

export function bracketToolLabels(d: Dict, host: string): BracketToolLabels {
  const s = (k: string) => t(d, `tool.bracket.${k}`);
  return {
    ...commonLabels(d, host),
    variantLabel: s("variantLabel"),
    singleLabel: s("singleLabel"),
    doubleLabel: s("doubleLabel"),
    thirdPlaceLabel: s("thirdPlaceLabel"),
    bracketResetLabel: s("bracketResetLabel"),
    matchTag: s("matchTag"),
    roundPrefix: t(d, "tool.roundRobin.roundPrefix"),
    wbTitle: s("wbTitle"),
    lbTitle: s("lbTitle"),
    gfTitle: s("gfTitle"),
    scrollAria: s("scrollAria"),
  };
}

export function roundRobinToolLabels(d: Dict, host: string): RoundRobinToolLabels {
  const s = (k: string) => t(d, `tool.roundRobin.${k}`);
  return {
    ...commonLabels(d, host),
    variantLabel: s("variantLabel"),
    leagueLabel: s("leagueLabel"),
    groupsKoLabel: s("groupsKoLabel"),
    legsLabel: s("legsLabel"),
    oneLegLabel: s("oneLegLabel"),
    twoLegsLabel: s("twoLegsLabel"),
    groupPrefix: s("groupPrefix"),
    roundPrefix: s("roundPrefix"),
    legPrefix: s("legPrefix"),
    koPreviewLine: s("koPreviewLine"),
    groupsMinError: s("groupsMinError"),
  };
}

export function swissToolLabels(d: Dict, host: string): SwissToolLabels {
  const s = (k: string) => t(d, `tool.swiss.${k}`);
  return {
    ...commonLabels(d, host),
    pairingLabel: s("pairingLabel"),
    foldLabel: s("foldLabel"),
    adjacentLabel: s("adjacentLabel"),
    roundLabel: s("roundLabel"),
    round1Label: s("round1Label"),
    round2Label: s("round2Label"),
    boardCol: s("boardCol"),
    whiteCol: s("whiteCol"),
    blackCol: s("blackCol"),
    r1ResultCol: s("r1ResultCol"),
    whiteWin: s("whiteWin"),
    drawLabel: s("drawLabel"),
    blackWin: s("blackWin"),
    byeNote: s("byeNote"),
    scrollAria: s("scrollAria"),
  };
}

export function americanoToolLabels(d: Dict, host: string): AmericanoToolLabels {
  const s = (k: string) => t(d, `tool.americano.${k}`);
  return {
    ...commonLabels(d, host),
    entrantsHint: s("entrantsHint"),
    modeLabel: s("modeLabel"),
    americanoLabel: s("americanoLabel"),
    mexicanoLabel: s("mexicanoLabel"),
    courtsLabel: s("courtsLabel"),
    roundsLabel: s("roundsLabel"),
    courtPrefix: s("courtPrefix"),
    roundPrefix: s("roundPrefix"),
    sitOutNote: s("sitOutNote"),
    mexicanoNote: s("mexicanoNote"),
    minPlayersError: s("minPlayersError"),
    entrantsHint32: s("entrantsHint"),
  };
}

export type AnyToolDictKey = ToolDictKey;
