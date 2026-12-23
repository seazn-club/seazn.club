import type { ProductImageKey } from "./product-images.ts";

export const ROLE_PAGES = [
  "club-nights",
  "junior-festivals",
  "leagues",
  "venues",
  "schools",
  "counties",
] as const;

export type RolePageSlug = (typeof ROLE_PAGES)[number];

export type RoleDictKey =
  | "clubNights"
  | "juniorFestivals"
  | "leagues"
  | "venues"
  | "schools"
  | "counties";

export interface RoleScenarioConfig {
  id: "primary" | "secondary";
  handoffHref: string;
}

export interface RolePageConfig {
  dictKey: RoleDictKey;
  cardImage: ProductImageKey;
  roadImages: readonly [ProductImageKey, ProductImageKey, ProductImageKey];
  phoneImages: readonly ProductImageKey[];
  scenarios: readonly [RoleScenarioConfig, RoleScenarioConfig];
  usesAdvancedFormats: boolean;
}

export const ROLE_CONFIG: Record<RolePageSlug, RolePageConfig> = {
  "club-nights": {
    dictKey: "clubNights",
    cardImage: "badmintonPadM",
    roadImages: ["formatWizardM", "badmintonPadM", "badmintonHubM"],
    phoneImages: ["badmintonMcM", "appPad2", "appOut"],
    scenarios: [
      { id: "primary", handoffHref: "/login?tab=signup" },
      { id: "secondary", handoffHref: "/start?sport=badminton&format=league&entrants=8" },
    ],
    usesAdvancedFormats: true,
  },
  "junior-festivals": {
    dictKey: "juniorFestivals",
    cardImage: "footballPadM",
    roadImages: ["formatDrawM", "footballPadM", "footballMcM"],
    phoneImages: ["matchdayCallM", "footballHubM", "mcM"],
    scenarios: [
      { id: "primary", handoffHref: "/start?sport=football&format=groups-knockout&entrants=16" },
      { id: "secondary", handoffHref: "/start?sport=football&format=knockout&entrants=8" },
    ],
    usesAdvancedFormats: false,
  },
  leagues: {
    dictKey: "leagues",
    cardImage: "hubM",
    roadImages: ["schedTrayM", "schedRepairM", "hubM"],
    phoneImages: ["footballPadM", "tabletennisPadM", "hubM"],
    scenarios: [
      { id: "primary", handoffHref: "/start?format=league&entrants=10" },
      { id: "secondary", handoffHref: "/start?format=league&entrants=6" },
    ],
    usesAdvancedFormats: false,
  },
  venues: {
    dictKey: "venues",
    cardImage: "matchdayCallM",
    roadImages: ["matchdayListM", "matchdayDeskD", "destM"],
    phoneImages: ["matchdayCallM", "appOffline"],
    scenarios: [
      { id: "primary", handoffHref: "/start?format=knockout&entrants=16" },
      { id: "secondary", handoffHref: "/start?format=groups-knockout&entrants=12" },
    ],
    usesAdvancedFormats: false,
  },
  schools: {
    dictKey: "schools",
    cardImage: "tabletennisPadM",
    roadImages: ["regFormM", "tabletennisPadM", "hubM"],
    phoneImages: ["tabletennisHubM", "badmintonPadM", "mcM"],
    scenarios: [
      { id: "primary", handoffHref: "/start?sport=tabletennis&format=swiss&entrants=12" },
      { id: "secondary", handoffHref: "/start?sport=badminton&format=knockout&entrants=16" },
    ],
    usesAdvancedFormats: false,
  },
  counties: {
    dictKey: "counties",
    cardImage: "tennisPadM",
    roadImages: ["regListM", "matchdayCalledM", "sponsorPublicM"],
    phoneImages: ["regEntryM", "tennisHubM", "badmintonMcM"],
    scenarios: [
      { id: "primary", handoffHref: "/start?sport=tennis&format=knockout&entrants=32" },
      { id: "secondary", handoffHref: "/start?sport=badminton&format=groups-knockout&entrants=16" },
    ],
    usesAdvancedFormats: false,
  },
};

export function isRolePage(slug: string): slug is RolePageSlug {
  return (ROLE_PAGES as readonly string[]).includes(slug);
}

export function roleKeyOf(slug: RolePageSlug): RoleDictKey {
  return ROLE_CONFIG[slug].dictKey;
}

export const FOR_INDEX_PATH = "/for";
export const COMPARE_SPREADSHEETS_PATH = "/compare/spreadsheets";
/** The "alternative to <tool>" pages; the tools are in lib/alternatives.ts. There is no page at the bare path. */
export const ALTERNATIVE_PATH = "/alternative";

export const COMPARE_ROAD_IMAGES: readonly [ProductImageKey, ProductImageKey, ProductImageKey] = [
  "formatWizardM",
  "schedRepairM",
  "hubM",
];

export const COMPARE_PHONE_IMAGES: readonly ProductImageKey[] = ["appPad2", "appOffline", "mcM"];
