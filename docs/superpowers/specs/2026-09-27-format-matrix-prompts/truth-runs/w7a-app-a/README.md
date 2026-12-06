# W7a truth run (W7a americano/mexicano app PR A, merge gate 1)

CI run **47594197488** (`matrix-truth.yml`, `scope=full`, `inject_visibility=none`, `workflow_dispatch` on `feat/w7a-americano-app-a`), harness commit
`8bba216232`, artifact `merged`. Evidence in `ci/`. **The run is complete** (`Run complete: yes`; no harness fault on any layer) and is the committed L3
baseline (`catalogue/baseline.json`). It is the fourth dispatch of the gate: 47588926280 held 8 harness faults (the browser driver's expectation lacked
the americano door defaults, and a mexicano Finish sits in the stage More menu), 47592123026 held 2 (an entrant-row matcher that also matched the minted
pair row, and one swiss_playoff cricket flake that was `works` in the runs either side). Fixes: a3d25af66b, 8bba216232.

| layer | cases | driven | works | refused | red | later | no path | planned |
|---|---|---|---|---|---|---|---|---|
| L1 | 186 | 186 | 183 | 0 | 3 | 0 | 0 | 0 |
| L2 | 1514 | 53 | 52 | 29 | 1 | 18 | 72 | 1342 |
| L3 | 764 | 764 | 753 | 11 | 0 | 0 | 0 | 0 |

Why re-baselined: W7a Task 4 removed the ten team-sport americano/mexicano cells (RB7-R8), so the regenerated pairwise cover seated seven cricket `test`
cases the W5 baseline lacked. All seven are `works` here: ladder#056, group_group_ko#060, knockout_third_place#064, group_only#073, league#091,
league_ko#092, league#098. `RESEATED_AWAITING_REBASELINE` is now `[]` and the pr-sample test reds if it is not.

## Reds left, and why they are tolerated
- L1 `swiss`, `swiss_playoff`, `swiss_knockout` x boardgame (`builder-posted-as-harness`, `stage[1].config.chess` built true, harness absent): the same three
  W5 T25 listed among its "8 reds left" in a run that read `Run complete: yes`. Completeness fails on harness faults only; a red is data.
- L2 `group_only|cricket|t20|F1@834` (`RefusedCall ... 422 WRONG_PHASE: already started`): not an americano, mexicano or ladder cell; `works` at @390 in the W5 run and
  not red in 47592123026. Not diagnosed here; it does not touch the L3 baseline.
No americano, mexicano or ladder cell is red in any layer.
