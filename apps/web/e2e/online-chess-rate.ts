// The Online Chess price the e2e specs expect. A package bought or changed today is priced at the catalogue's credits per 16 players
// (`online_chess.credits_per_16`; owner ruling 2026-12-13, seeded by V577: Community 2, Pro 2), so a spec's expected totals are the leaf's
// arithmetic at that rate. The rate is typed here, not read from the catalogue, so a catalogue change reds the walkthrough's premise test
// (`online-chess-credits.spec.ts`) instead of moving every expected number with it.
import { packagePrice, type OnlineSize } from "../src/lib/online-chess-package";

export const CATALOGUE_RATE = 2;
export const RATE_FEATURE_KEY = "online_chess.credits_per_16";

/** What a package of `size` costs today, with or without the Fair-play camera. */
export const onlinePrice = (size: OnlineSize, cameras = false): number => packagePrice(size, cameras, CATALOGUE_RATE);
