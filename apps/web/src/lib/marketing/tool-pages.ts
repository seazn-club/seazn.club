/**
 * The merged Format + Free Tool + Printable Template landing pages under /[lang]/tools/[tool].
 * Wave order, not alphabetical: later waves APPEND and never reorder.
 * Zero imports so both Next.js and scripts/ (`tsconfig.scripts.json`, no `@/` alias) can read it.
 */
export const TOOL_PAGES = [
  "bracket-generator",
  "round-robin-generator",
  "swiss-pairing",
  "americano-generator",
] as const;

export type ToolPageKey = (typeof TOOL_PAGES)[number];

export function isToolPage(s: string): s is ToolPageKey {
  return (TOOL_PAGES as readonly string[]).includes(s);
}

const TOOL_KEY_MAP: Record<ToolPageKey, "bracket" | "roundRobin" | "swiss" | "americano"> = {
  "bracket-generator": "bracket",
  "round-robin-generator": "roundRobin",
  "swiss-pairing": "swiss",
  "americano-generator": "americano",
};

export type ToolDictKey = (typeof TOOL_KEY_MAP)[ToolPageKey];

export function toolKeyOf(slug: ToolPageKey): ToolDictKey {
  return TOOL_KEY_MAP[slug];
}

export interface ToolConfig {
  slug: ToolPageKey;
  dictKey: ToolDictKey;
  handoffFormat: "knockout" | "league" | "swiss" | "americano";
  helpFamilies: readonly string[];
  defaultEntrants: readonly string[];
}

export const TOOL_CONFIG: Record<ToolPageKey, ToolConfig> = {
  "bracket-generator": {
    slug: "bracket-generator",
    dictKey: "bracket",
    handoffFormat: "knockout",
    helpFamilies: ["knockout", "double_elim"],
    defaultEntrants: [
      "Southend Swifts",
      "Rayleigh Rovers",
      "Thorpe Bay Tigers",
      "Hadleigh Hawks",
      "Leigh Lions",
      "Canvey Comets",
      "Rochford Royals",
      "Hockley Heat",
    ],
  },
  "round-robin-generator": {
    slug: "round-robin-generator",
    dictKey: "roundRobin",
    handoffFormat: "league",
    helpFamilies: ["league", "groups-knockout"],
    defaultEntrants: [
      "Southend Swifts",
      "Rayleigh Rovers",
      "Thorpe Bay Tigers",
      "Hadleigh Hawks",
      "Leigh Lions",
      "Canvey Comets",
    ],
  },
  "swiss-pairing": {
    slug: "swiss-pairing",
    dictKey: "swiss",
    handoffFormat: "swiss",
    helpFamilies: ["swiss"],
    defaultEntrants: [
      "Meena A.",
      "Ravi A.",
      "Neha Patel",
      "Arjun Nair",
      "Isha Rao",
      "Rohan Das",
      "Priya Nair",
      "Elin Shah",
    ],
  },
  "americano-generator": {
    slug: "americano-generator",
    dictKey: "americano",
    handoffFormat: "americano",
    helpFamilies: ["americano"],
    defaultEntrants: [
      "Priya Nair",
      "Lucas Meyer",
      "Hannah Cole",
      "Devon Patel",
      "Nadia Rossi",
      "Tomás Silva",
      "Claire Dupont",
      "Jonas Berg",
    ],
  },
};

export const TOOL_LIMITS = {
  minEntrants: 2,
  groupsMinEntrants: 4,
  americanoMinPlayers: 4,
  americanoMaxPlayers: 32,
  americanoMaxCourts: 8,
  americanoMaxRounds: 15,
  maxEntrants: 64,
  maxNameLength: 60,
} as const;
