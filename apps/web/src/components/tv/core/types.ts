// The live layer's hand-off to the core (hall TV Task 4 defines the type, Task 6's `useCourtLive` / `useWallLive` returns it): how
// the feed to this screen is doing. `health` is the overlay's own three (`live`, `stale`, `offline`), so a TV that lost its feed reads
// like the stream overlay that did.
import type { TvHealth } from "../designs/types";

export type CourtLive = { health: TvHealth };
