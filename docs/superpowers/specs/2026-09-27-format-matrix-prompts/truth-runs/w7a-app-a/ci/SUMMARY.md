# Matrix truth run summary

Previous complete run: 2026-12-05 (0 days ago) — run 47510512023

Harness faults in this run: none (3 of 3 layers present).

**Run complete: yes** — every layer merged, no merged case is a harness fault, and a `judge faults` verdict (exit 0) is bound to each layer's merged run.

Harness-green: needs 3 runs — `matrix:judge across` (PR-B Task 17)

## Layers

| layer | scope | run | shards | cases | driven | ✅ works | ⛔ refused | ❌ red | ⏳ later | ⬜ needs_ruling | 🚫 no_path | ░ planned | ░ unplanned |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| L1 | L1 (grid) | ci-47594197488-1-l1 | 8 | 186 | 186 | 183 | 0 | 3 | 0 | 0 | 0 | 0 | 0 |
| L2 | L2 (grid) | ci-47594197488-1-l2 | 2 | 1514 | 53 | 52 | 29 | 1 | 18 | 0 | 72 | 1342 | 0 |
| L3 | — | ci-47594197488-1-l3 | 2 | 764 | 764 | 753 | 11 | 0 | 0 | 0 | 0 | 0 | 0 |

## Planned ░ by atom

- L1: no planned ░ (every planned case is a 🚫, or the plan drives all it holds)
**L2** — 1342 planned ░ across 83 atoms:

| atom | planned |
|---|---|
| C1 | 18 |
| C2 | 18 |
| C3a | 18 |
| C3b | 18 |
| C6a | 18 |
| C6b | 18 |
| C7 | 18 |
| D3 | 18 |
| D5a | 18 |
| D5b | 18 |
| D6 | 18 |
| D7 | 18 |
| E1 | 18 |
| E3 | 18 |
| E4a | 18 |
| E4b | 18 |
| F2 | 18 |
| M10 | 18 |
| M11 | 18 |
| M12a | 18 |
| M2 | 18 |
| M3 | 18 |
| M4a | 18 |
| M6 | 18 |
| M7a | 18 |
| M7b | 18 |
| M8a | 18 |
| M8b | 18 |
| M9a | 18 |
| M9b | 18 |
| P1 | 18 |
| P3 | 18 |
| P4 | 18 |
| P5a | 18 |
| P6 | 18 |
| R1 | 18 |
| R10 | 18 |
| R11a | 18 |
| R11b | 18 |
| R12a | 18 |
| R12b | 18 |
| R16 | 18 |
| R2 | 18 |
| R3 | 18 |
| R4c | 18 |
| R5 | 18 |
| R7 | 18 |
| R8 | 18 |
| R9a | 18 |
| R9b | 18 |
| X1a | 18 |
| X1b | 18 |
| X3 | 18 |
| X4a | 18 |
| X4b | 18 |
| X4c | 18 |
| M12c | 16 |
| M4b | 16 |
| R14 | 15 |
| F8 | 14 |
| M12b | 14 |
| C4 | 13 |
| F5a | 13 |
| F5b | 13 |
| F6 | 13 |
| F7 | 13 |
| M5 | 13 |
| P7 | 13 |
| X2 | 13 |
| Q4a | 12 |
| F3 | 11 |
| F4 | 11 |
| P2 | 11 |
| P5b | 11 |
| Q1a | 11 |
| Q1b | 11 |
| Q2 | 11 |
| Q3 | 11 |
| Q5a | 11 |
| Q5b | 11 |
| R15 | 11 |
| R4b | 11 |
| R6 | 11 |

- L3: no planned ░ (every planned case is a 🚫, or the plan drives all it holds)
## Harness faults

None in the 3 layers present: no crash, harness error, vacuous red, setup refusal or unplanned ░ (D6; planned ░ allowed, ruling 65).

## Timings (driven cases only)

| layer | driven | p50 | p90 | max |
|---|---|---|---|---|
| L1 | 186 | 24.6 s | 51.9 s | 130.2 s |
| L2 | 53 | 23.5 s | 30.2 s | 123.9 s |
| L3 | 764 | 3.5 s | 7.2 s | 11.0 s |

## Judge verdicts

- `merged/L1/judge.json`: L1 faults over 1 run (ci-47594197488-1-l1) — exit 0, 186 cases compared, 0 faults, 0 differing, 0 regressed
- `merged/L2/judge.json`: L2 faults over 1 run (ci-47594197488-1-l2) — exit 0, 1514 cases compared, 0 faults, 0 differing, 0 regressed
- `merged/L3/judge.json`: L3 faults over 1 run (ci-47594197488-1-l3) — exit 0, 764 cases compared, 0 faults, 0 differing, 0 regressed

## Weekly diff (informational)

16 cases changed state since run 47510512023 (1889 compared):

- L1: 186 cases in both runs, 0 added and 10 removed since
  - ❌→✅ (6): `group_playoffs|cricket|t20|LIFECYCLE@1280`, `mexicano|carrom|club-29|LIFECYCLE@1280`, `mexicano|generic|score|LIFECYCLE@1280`, `mexicano|badminton|bwf-3x15|LIFECYCLE@1280`, `mexicano|tabletennis|bo5|LIFECYCLE@1280`, `mexicano|tennis|tour|LIFECYCLE@1280`
- L2: 946 cases in both runs, 568 added and 567 removed since, no state changed
- L3: 757 cases in both runs, 7 added and 49 removed since
  - ❌→✅ (10): `mexicano|carrom|club-29|M1`, `mexicano|carrom|club-29|F1`, `mexicano|generic|score|M1`, `mexicano|generic|score|F1`, `mexicano|badminton|bwf-3x15|M1`, `mexicano|badminton|bwf-3x15|F1`, `mexicano|tabletennis|bo5|M1`, `mexicano|tabletennis|bo5|F1`, `mexicano|tennis|tour|M1`, `mexicano|tennis|tour|F1`
