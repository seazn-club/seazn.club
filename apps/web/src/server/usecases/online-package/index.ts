// server/usecases/online-package/ — an Online Chess division's package: the size bought with Seazn credits (spec
// docs/superpowers/specs/2026-11-23-online-chess-credits-design.md §7). The barrel is the map; read the ONE module you need.
//   types.ts   PackageRow, BucketSplit, Returnable, ReturnPlan — the shapes the modules share
//   read.ts    livePackage — the division's live package row (optionally `for update`), its size asserted on the ladder
//   read.ts    + derivedCameras (P9) and countedRounds (P15): what a division's stages say about its price
//   ledger.ts  planDebit / debitForPackage, returnableFor / planReturn / refundForPackage, OnlineChessNoCreditsError —
//              the package's consume and refund rows on org_stream_credits, monthly first and P21's return order;
//              returnableLater - what is left to return once an archived division can be deleted, for the danger zone's figure
//   rate.ts    readOnlineRate / OnlinePriceUnreadError — the catalogue's credits per 16 players (read before a transaction; null when unreadable),
//              and the typed 500 a quote that must price at an unreadable one raises
//   format.ts  assertOnlineFormat / assertRoundsFit / assertDivisionRoundsFit / divisionsNeedingCameraUpgrade / assertCamerasPaidFor —
//              the format, rounds and camera gates, asked before round 1 (the refusals' builders live here too)
//   quote.ts   quoteLocked / onlinePackageQuote / readPackageFacts — what a size costs, what is owed or returned, and whether it
//              is refused; one answer for the price line, the pay line and the receipt. Writes and locks nothing.
//   pay.ts     payOnlinePackage / payOnlinePackageInTx — pay, upgrade, add cameras and move down: the quote turned into ledger
//              rows and package-row state under the division, money and row locks, exactly once by state
//   reversals.ts markReversal / netPackSpendSince / revokedForIntent — the card-refund claw-back's marker and netted attribution
//              (a leaf: stream-credits.ts reads it without a cycle)
//   gate.ts    gateFirstOpen / freezeOnlinePackage — the payment door at "Open round": a frozen row asks nothing; otherwise the
//              optional pay-and-open, then a paid package that covers the division (402 ONLINE_CHESS_UNPAID), then the freeze (P8)
//   settle.ts  settleReversals — after a package returns credits, take what a reversed pack still owes (§7.5)
//   refund.ts  refundOnlinePackageLocked / planPackageDelete / applyPackageDelete — the full refund, and the package half of the
//              division delete and the competition delete (prelude plans, epilogue applies);
//              fullRefundOf / packageRefundPreview — what a full refund gives back, and the danger zone's read of it before a door
//   events.ts  capturePackageEvent / payEvent / refundEvents - the package's PostHog events (bought, resized, refunded), sent after the commit
//   unpaid.ts  listUnpaidOnlineDivisions - the divisions of a competition that still owe their package (the competition page's "Not paid" flag)
//   view.ts    onlinePackageView — the facts the Division rules strip draws its size select and price line from: the
//              quote's own reads (places held, counted rounds, cameras, balance) plus the live row's stored and paid state
//   size.ts    assertSizeFits / lockOnlineSize / decideOnlineSize / writeOnlineSize — the package half of the division create and
//              save: the unpaid row and its size, written in the door's privileged epilogue
export * from "./types";
export * from "./ledger";
export * from "./read";
export * from "./rate";
export * from "./quote";
export * from "./format";
export * from "./pay";
export * from "./gate";
export * from "./events";
export * from "./settle";
export * from "./refund";
export * from "./size";
export * from "./unpaid";
export * from "./view";
