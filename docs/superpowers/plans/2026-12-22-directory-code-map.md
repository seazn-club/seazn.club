# Directory redesign: code map for steps 2-8

Read-only map. Tree: `/Users/ashokhein/github/seazn.club/.claude/worktrees/directory-redesign`, branch `feat/directory-players-list` at 04263f5ed2 (step 1 on top of main with #1431 and #1434). The design branch `feat/directory-redesign` is a separate worktree at 6666835171 and is not an ancestor.
Every entry was opened and read unless marked (grep).
Short paths: `S/` = `apps/web/src/`, `U/` = `apps/web/src/server/usecases/`, `API/` = `apps/web/src/app/api/v1/`, `V2/` = `apps/web/src/components/v2/`.

---------------------------------------------------------------------
## 0. Findings against the design (read first)

1. "Matches played reuse the reader behind `careerMatchesByDivision`": it returns COUNTS per division (`Map<division_id, {sport_key, variant_key, matches}>`), never match rows. "The page lists recent matches" has no row-level org reader today. The one-reader test pins its two readers by file AND function name, and fails any third template that interpolates `appearanceSide(`. A row-level query therefore lands inside one of those two functions, or changes READERS (section B).
2. "The review page is the only merge screen" + "Matching stays exact-name, same lane": today the Players list merges ANY two hand-picked players (`V2/persons-panel.tsx:408`), whatever their names. The design lists "merge with another player" as a player-page action but names no picker for the second player.
3. "Step 5 moves those actions to the official page and only then takes officials out of this list": `deleteOfficial` deletes only the `officials` row; the official-lane person survives. After removal from the Players list that person's login, invite and consent have no screen.
4. "every official has at least one role": true through the API (min 1). The database has no check, and the API-only import can store an empty list from a cell of only separators.
5. "courts with no hours" (needs attention): a court with zero `court_hours` rows is OPEN ALL DAY to the scheduler. Today's panel prints "Closed all day." for each empty weekday (`en/ui.json:2319`).
6. "A new court is offered the shared week.": #1431 added a second place that creates courts, the court picker's "Add court" (`V2/shared/court-add-form.tsx`), which sends a name only.
7. "The nav menu shows the four sections": there is no menu today; Directory is a plain link.
8. "From `feat/match-day-c6`, reuse the action menu, archived switch, strings and tests": correct source, and it is still UNMERGED. Merging it into this tree conflicts in `V2/venues-panel.tsx` and `apps/web/e2e/mobile.spec.ts` (deleted here, split into `e2e/mobile/*`).

Premise in the dispatch brief that is false: #1431 did not add a "This week" receipt, grouped hours sentences, an archived switch or an action menu (section E).

Confirmed true: `/clubs/[id]` uses the session's org; several roles open to every plan (V319); `max_per_day` accepted by the API with no editing screen; blocked-date route exists; no assignments read keyed on an official; calendar save replaces hours and exceptions together; one date holds one rule per court; quarter-hour steps are the default; invite, unlink and consent edits for a person are only in the Players list.

---------------------------------------------------------------------
## A. Auth and page helpers

`S/server/page-auth.ts`
- :26 `interface PageAuth { auth: AuthCtx; user: User; org: OrgMembership; canEdit: boolean }`
- :92 `requirePageAuth(opts: { next?: unknown } = {}): Promise<PageAuth>` - cookie org, else first org
- :131 `interface RenameTail { tail?: string; search?: string }`
- :144 `requireOrgPage(orgSlug: string, opts: RenameTail = {}): Promise<PageAuth>` - no session: /login; renamed slug: permanent redirect to org home + tail + search; unknown or non-member: notFound()
- :347 `requireResourcePageAuth(kind: ResourceKind, id: string): Promise<PageAuth & { canScore: boolean }>` - 404 on unknown id or non-member

canEdit = `isEditorRole(org.role)` in every helper. `S/lib/types.ts:20` ORG_ROLES owner|admin|viewer; :24 EDITOR_ROLES owner|admin; :28 `isEditorRole(role: OrgRole | null): boolean`.

`ResourceKind` (`S/server/api-v1/auth.ts` ~:370-386, ORG_TABLES): competition, division, stage, entrant, person, fixture, registration, club, team, import, official, fixture_official, suspension, org_post. **No venue and no court kind.** Same file: requireAuth (cookie org), requireResourceAuth(req, kind, id, scope) (row's org), requireOrgAuth(req, orgId, scope) (path's org), resourceOrg, assertUuid, isUuid.

Rename rule: each page passes its own `tail` and `searchOf(sp)` (`S/lib/routes.ts`). Test: `S/server/__tests__/page-auth-rename-tail.test.ts` (first 70 lines read; it reads page sources, the rest not opened).

Cookie org: collection routes use the cookie's org, not the address's. `S/app/o/[orgSlug]/layout.tsx:63` mounts `ActiveOrgSync` (`S/components/active-org-sync.tsx`), which corrects the cookie AFTER load through POST /api/orgs/active. Cookie-org routes: POST/GET /persons, /clubs, /teams, /officials; /clubs/logos; /officials/import; /persons/duplicates; /persons/merges and its reverse.

Breadcrumbs: `S/lib/breadcrumb-chain.ts:107` returns [] when the first segment is sponsors, streaming or directory, so deeper /directory paths have none either.

---------------------------------------------------------------------
## B. Players

### U/persons.ts
- :17 `PersonRow { id, full_name, dob, gender, consent, external_ref, photo_path, user_id, created_at, lane, claim_pending? }`
- :55 `listPersons(auth: AuthCtx, query: ListQuery): Promise<Page<PersonRow>>`
- :81 `ConsolePersonsQuery { q: string; clubId: string | null; addedRecently: boolean; page: number; per: number }`
- :93 `ConsolePersonsPage { items, total, page, pages }`
- :110 `listPersonsForConsole(auth: AuthCtx, query: ConsolePersonsQuery): Promise<ConsolePersonsPage>` - every lane, unmerged only
- :141 `createPerson(auth: AuthCtx, input: CreatePerson): Promise<PersonRow>`
- :152 `PhotoFile { contentType: string; bytes: Buffer }`
- :160 `uploadPersonPhotoBytes(orgId: string, file: PhotoFile): Promise<string>`
- :174 `setPersonPhoto(auth: AuthCtx, id: string, file: PhotoFile): Promise<PersonRow>`
- :190 `getPerson(auth: AuthCtx, id: string): Promise<PersonRow>` - 404 for a merged row
- :206 `patchPerson(auth: AuthCtx, id: string, patch: PatchPerson): Promise<PersonRow>`
- :242 `getProfile(auth, personId: string, sportKey: string): Promise<unknown>`
- :252 `putProfile(auth, personId, sportKey, input: PutProfile): Promise<unknown>`

### U/person-duplicates.ts
- :18 `type Evidence` - kinds name | dob | shared_entrant, each with detail
- :23 `Candidate { a: PersonRow; b: PersonRow; score: number; evidence: Evidence[] }`
- :66 `listDuplicateCandidates(auth: AuthCtx, opts: { limit?: number }): Promise<{ items: Candidate[] }>` - default 50, max 200, NO total
- Exact folded name, same lane. Leaves out differing non-null dob, two different user_ids, merged rows. Pair order is by (created_at, id), not by id. Rows come back without `lane`.

### U/person-merge.ts
- :79 DEPENDENT_TABLES (not exported): entrant_members, player_profiles, lineups, team_members, player_stat_snapshots, fixture_availability, fixture_absences, americano_presence, person_claims, suspensions, officials
- :103 RevealedConflicts; :114 `MergeResult { merge_id, survivor, revealed }`
- :129 `resolveConsent(survivor: unknown, absorbed: unknown): Record<string, unknown>`
- :236 `mergePersons(auth: AuthCtx, survivorId: string, absorbedId: string, opts: { confirmedBy: string; allowDobMismatch?: boolean }): Promise<MergeResult>`
- :613 `reverseMerge(auth: AuthCtx, mergeId: string, opts: { confirmedBy: string }): Promise<void>` - last in, first out only
- :787 `MergeLogEntry { merge_id, survivor_id, absorbed_id, survivor_name, absorbed_name, created_at, reversed_at }`
- :827 `listMerges(auth: AuthCtx, opts: { limit?: number } = {}): Promise<{ items: MergeLogEntry[] }>` - default 50, max 200
- Refusal codes: PERSON_NOT_FOUND, MERGE_SELF, MERGE_CROSS_ORG, MERGE_TOMBSTONE, MERGE_CROSS_LANE, MERGE_DOB_MISMATCH, MERGE_SEATED_TOGETHER, MERGE_TWO_ACCOUNTS, MERGE_ROSTER_CHANGED, MERGE_NOT_FOUND, MERGE_ALREADY_REVERSED, MERGE_SUPERSEDED
- `U/__tests__/person-merge-schema.test.ts` (read in full) does not enumerate person-linked tables, so nothing flags a new one that DEPENDENT_TABLES misses.

### U/person-claims.ts (session editors only; the email secret must never reach a console response)
- :63 ClaimRow; :141 ClaimInviteMail
- :162 `createClaimInvite(auth, personId: string, email: string, mail?: ClaimInviteMail): Promise<ClaimRow & ClaimSecrets & { person_name: string; org_name: string; outboxId: string | null }>`
- :255 `revokeClaimInvite(auth, personId: string): Promise<ClaimRow | null>`
- :267 `getOpenClaim(auth, personId: string): Promise<ClaimRow | null>`
- :629 `unlinkPerson(auth, personId: string): Promise<void>`

### U/player-stats.ts
- :913 COMPLETED_FIXTURE_STATUSES; :922 STATS_MATCH_STATUSES
- :937 `type MatchesOwner = { by: "person"; personId: string } | { by: "claimedPersons"; userId: string }`
- :948 `placedDivisions(q: Queryable, owner: MatchesOwner)` - SQL subquery of division_ids (roster row or player sheet row)
- :963 `StatsFixture { id; sport_key; module_version }`
- :984 `fixturesPlayedInStats(db: Queryable, fixtures: readonly StatsFixture[]): Promise<Set<string>>` - drops walkovers and empty abandons
- :991 StatsReading; :998 `fixturesStatsReading(db, fixtures): Promise<Map<string, StatsReading>>`
- :1055 `countMatchesByDivision(db, owner, divisionIds: readonly string[]): Promise<Map<string, number>>`
- :1068 `careerMatchesByDivision(db: Queryable, owner: MatchesOwner, divisionIds: readonly string[]): Promise<Map<string, CareerPlayedDivision>>`
- :1119 `personCareerStats(auth, personId): Promise<{ sports: CareerSportStats[] }>` - gated on `stats.player.career`
- Not exported: personDivisionScope :637, careerReadableDivisions :719, ownedPersons :940
- `S/server/player-stats.ts:117` `CareerPlayedDivision { sport_key: string; variant_key: string; matches: number }`
- Callers of careerMatchesByDivision: `S/server/public-site/data.ts:1877`, `U/me.ts:504`, `U/player-stats.ts:1060, 1165`

### S/server/appearances.ts (the rule itself)
- :56 `appearanceSide(q: Queryable)` - LATERAL body; caller binds `f` (fixture) and `p` (person with lane); yields entrant_id, slot, precedence, is_home
- :109 `benchRowIsAppearance(sportKey: string, figures: PersonFigures | undefined): boolean`
- :114 `sportHasFigures(sportKey: string): boolean`
- :120 `rowIsAppearance(row: { slot: string | null; sportKey: string }, figures: PersonFigures | undefined): boolean`
- :127 `figurePeople(db: Queryable, personId: string): Promise<string[]>`
- :140 `AppearanceRow { fixtureId; slot; sportKey; personId }`
- :154 `appearedFixtureIds(db: Queryable, rows: readonly AppearanceRow[]): Promise<Set<string>>`

### S/server/__tests__/appearance-rule-one-reader.test.ts
- Parses every tagged template under apps/web/src. Shapes caught: lineup-role; lane (`lane` or `role` compared with player|coach|staff; `'official'` is not matched); roster-side (entrant_members with home/away_entrant_id in one template); lineup-side.
- :44-47 READERS, exactly two, by file and function name: `careerMatchesByDivision`; `readPlayerMatchSeeds` (`S/server/public-site/public-player-matches.ts:326`).
- :239-242 fails on any third template interpolating `appearanceSide(`. Moving the query into a helper changes the pinned function name.
- :55-135 exemptions: `{ file, fn, sites, reason }`. file relative to apps/web; fn = nearest named enclosing function; sites = exact count (more or fewer fails); reason longer than 20 characters.
- :65 precedent for a next match: `readPlayerUpcoming`, sites 1.

Public readers (masked): `readPlayerMatchSeeds(sql, args: MatchArgs)` per competition; `readPlayerUpcoming(sql: Sql, args: UpcomingArgs): Promise<PlayerUpcomingRow[]>` :637, org-wide.

### Person routes
| Route | Methods, body | Org from |
|---|---|---|
| API/persons/route.ts | GET cursor list; POST CreatePerson | cookie |
| API/persons/[id]/route.ts | GET; PATCH PatchPerson { full_name, dob, gender m/f/x, consent { public_name?, public_photo? }, external_ref }, at least one | row |
| API/persons/[id]/photo/route.ts | POST multipart `file` (no DELETE) | row |
| API/persons/[id]/claim-invites/route.ts | POST CreateClaimInvite { email }; GET; DELETE | row |
| API/persons/[id]/unlink/route.ts | POST, no body | row |
| API/persons/[id]/merge/route.ts | POST MergePersons { duplicate_id, confirmed: true, allow_dob_mismatch? } | row |
| API/persons/duplicates/route.ts | GET ?limit | cookie |
| API/persons/merges/route.ts | GET ?limit | cookie |
| API/persons/merges/[id]/reverse/route.ts | POST ReverseMerge { confirmed: true } | cookie |
| API/persons/[id]/stats/route.ts | GET ?group=sport, ?division_id | row |

Consent has no route of its own: it is the person PATCH.
Schemas `S/server/api-v1/schemas/persons.ts`: Consent :14, CreatePerson :21, PatchPerson :31, MergePersons :53 (ReverseMerge just after), CreateClaimInvite :91.

### Player components
- `V2/persons-panel.tsx:52` `PersonsPanel({ persons, storageBase, canEdit, list: PlayersListPosition })`; :440 PersonNameCell; :523 PersonNameInput. Mounts PersonForm :138, InviteClaim :278, MergeConfirmDialog :408. Rename PATCH :125, consent PATCH :248. Its `playersHref` links: :78, :172, :360, :366.
- `V2/person-form.tsx:11` PersonDraft; :19 `uploadPersonPhoto(personId: string, photo: File): Promise<void>`; :31 `PersonForm({ busy, onSubmit: (payload: PersonDraft, photo: File | null) => void, submitLabel, busyLabel, layout: "card" | "dialog", resetOnSubmit?, autoFocusName?, initialName?, testIdPrefix, onCancel, cancelLabel })` - collects name, dob, gender, consent, photo; NOT external_ref. Create only today. Also mounted in `V2/new-player-dialog.tsx:39`.
- `V2/invite-claim.tsx:21` `InviteClaim({ personId: string; personName: string; claimed: boolean; claimPending: boolean })` - invite, revoke and unlink
- `V2/duplicates-panel.tsx`: :31 DupPerson; :157 mergeErrorText; :175 `DuplicatesPanel({ candidates: DupCandidate[]; canEdit: boolean })`; :438 `MergeConfirmDialog({ a: DupPerson; b: DupPerson; onCancel; onMerged: (result, survivor, absorbed) => void })` (keeps `a` by default); :730 `MergeOutcomeCard({ survivorName, boards, onUndo, onClose })`; :848 `MergeHistoryList({ entries: MergeEntry[]; onUndo })`; :899 `ReverseConfirmDialog({ entry, onCancel, onReversed, onError })`
- `V2/players-filter-bar.tsx`, `V2/players-pager.tsx`
- `S/lib/players-list.ts`: :7 PLAYERS_PER_PAGE [25, 50, 100]; :10 PLAYERS_SEARCH_MAX 200; :22 PlayersQuery; :30 `playersQueryOf(sp): PlayersQuery`; :47 `playersHref(orgSlug: string, state: Partial<PlayersQuery>): string`; :61 `pagerItems(page: number, pages: number): (number | "gap")[]`

---------------------------------------------------------------------
## C. Clubs and teams

### U/clubs.ts
- :17 ClubRow; :36 `listClubs(auth): Promise<ClubRow[]>`
- :41 ClubWithMeta (+ team_count, primary_contact); :52 `listClubsWithMeta(auth): Promise<ClubWithMeta[]>` - unpaged
- :62 CreateClubInput; :72 `createClub(auth, input: CreateClubInput): Promise<ClubRow>`
- :119 `getClub(auth, id: string): Promise<ClubRow & { teams: unknown[]; contacts: ClubContactRow[] }>` - each team carries `entries` { division_id, entrant_id, division_name, competition_id }; the only club-entries read
- :146 PatchClubInput; :158 `patchClub(auth, id, patch: PatchClubInput): Promise<ClubRow>`
- :182 `deleteClub(auth, id): Promise<void>` - teams survive
- :197 ClubContactRow; :210 `listClubContacts(auth, clubId): Promise<ClubContactRow[]>`; :220 ContactInput
- :225 `createClubContact(auth, clubId, input: ContactInput): Promise<ClubContactRow>`
- :241 `patchClubContact(auth, clubId, contactId, patch: Partial<ContactInput>): Promise<ClubContactRow>`
- :263 `deleteClubContact(auth, clubId, contactId): Promise<void>`
- :307 bulkAssignLogos; :408 `participantRows(auth, filter: { clubId?: string; divisionId?: string }): Promise<ParticipantExportRow[]>`

### U/teams.ts
- :29 TeamListRow; :45 `listTeams(auth): Promise<TeamListRow[]>` - unpaged; reads `team_display_v`, which does NOT inherit row security, so its explicit org_id filter is required
- :64 TeamRow; :71 SquadMember
- :81 `createTeam(auth, input: { name: string; short_name?: string | null; club_id?: string | null }): Promise<TeamRow>`
- :106 `setTeamClub(auth, teamId: string, clubId: string | null): Promise<TeamRow>`
- :138 `setTeamLogo(auth, teamId, file: { contentType: string; bytes: Buffer }): Promise<{ logo_path: string }>`; :160 `removeTeamLogo(auth, teamId): Promise<void>`
- :171 listEntrantLogoUrls; :193 `loadTeamSquad(tx, teamId)`
- :199 `getTeamSquad(auth, teamId): Promise<TeamRow & { members: SquadMember[] }>`
- :223 TeamSquadEligibilityWarning; :256 `setTeamSquad(auth, teamId, members: MemberInput[]): Promise<TeamRow & { members: SquadMember[]; eligibility_warnings: TeamSquadEligibilityWarning[] }>` - full replace

**No team rename and no team delete**, in usecase or route (all exports of U/teams.ts and every file under API/teams read).
Gate `clubs.hierarchy`: createClub, patchClub, deleteClub, createTeam, setTeamClub, setTeamSquad. Contacts are not gated. Caps: clubs.max, teams.max, teams.squad_max.

### Routes
| Route | Methods, body |
|---|---|
| API/clubs/route.ts | GET; POST CreateClub (cookie org) |
| API/clubs/[id]/route.ts | GET; PATCH PatchClub; DELETE |
| API/clubs/[id]/teams/route.ts | POST CreateTeam |
| API/clubs/[id]/contacts/route.ts | GET; POST CreateClubContact |
| API/clubs/[id]/contacts/[contactId]/route.ts | PATCH PatchClubContact; DELETE |
| API/clubs/logos/route.ts | POST multipart files / mapping / assign_remaining (cookie org) |
| API/teams/route.ts | GET; POST CreateTeamStandalone (cookie org) |
| API/teams/[id]/route.ts | PATCH PatchTeam { club_id: uuid or null } only |
| API/teams/[id]/logo/route.ts | POST; DELETE |
| API/teams/[id]/squad/route.ts | GET; PUT SetTeamSquad { members } |

Schemas: `schemas/clubs.ts` CreateClub :26, PatchClub :37, ClubContact :51, CreateClubContact :57 (role_key secretary|chairman|treasurer|welfare|manager|other), PatchClubContact :65, CreateTeamStandalone :69, PatchTeam :75; `schemas/entrants.ts` EntrantMemberInput :22, CreateTeam :97 (SetTeamSquad just after).

### Tables
- clubs `db/migration/jul3/V242__clubs_and_imports.sql:7`; club_contacts `db/migration/deltas/V292__clubs_teams_redesign.sql:13`; teams `db/migration/v2-engine/tables/V206__teams.sql:1` (club_id arrives later)
- team_members `db/migration/deltas/V257__team_members.sql`: team_id, person_id, org_id, squad_number, default_position_key, is_captain, roles; PK (team_id, person_id); forced RLS. No created or joined date. Indexes: team_id (V257), person_id (V275:25).

### Pages and components
- `S/app/clubs/[id]/page.tsx`: TABS overview, teams, entries :23; `requirePageAuth()` :35; back link :50; tab links :77; OverviewTab :90; TeamsTab :114; EntriesTab :135. Contacts sit inside OverviewTab, not a tab.
- `V2/club-hub/overview-tab.tsx:71` `OverviewTab({ club: ClubFull; canEdit: boolean; storageBase: string; viewerPlan: ViewerPlan })`; after delete it goes to the Clubs tab :431
- `V2/club-hub/teams-tab.tsx:35` effectiveBadge; :44 `TeamsTab({ club, canEdit, storageBase, viewerPlan })`
- `V2/club-hub/entries-tab.tsx:24` enteredTeams; :28 `EntriesTab({ club })`
- `V2/club-hub/kit-style.ts:21` kitStripeStyle; :32 kitChipStyle
- `V2/clubs-teams-list.tsx:36` partitionDirectory; :69 `ClubsTeamsList({ clubs, teams, storageBase, canEdit, viewerPlan })`

### TeamSquadEditor
- `V2/club-hub/team-squad-editor.tsx:119` props `{ teamId: string; initial: SquadMember[]; persons: PersonLite[]; canEdit: boolean; onSaved: (members: SquadMember[]) => void; onError: (msg: string) => void; onPaywall: (feature: string) => void }`. ONE mount: :362, inside TeamSquadPanel.
- :312 `TeamSquadPanel({ teamId: string; canEdit: boolean; viewerPlan: ViewerPlan })`. TWO mounts: `V2/club-hub/teams-tab.tsx:339`, `V2/clubs-teams-list.tsx:295`.
- It loads people by paging GET /api/v1/persons, at most 20 x 100 = 2,000, oldest first; quick-add POSTs /api/v1/persons.

---------------------------------------------------------------------
## D. Officials

### U/officials.ts
- :40 `OfficialRow { id, person_id, entrant_id, display_name, email, role_keys, home_pool_id, max_per_day, created_at }`
- :64 CreateOfficialInput; :67 PatchOfficialInput
- :70 `listOfficials(auth): Promise<OfficialRow[]>`; :75 OfficialConsoleRow (+ claimed, invite_pending); :83 `listOfficialsForConsole(auth): Promise<OfficialConsoleRow[]>` - unpaged
- :96 OfficialBlackoutRow; :104 `loadOfficialBlackouts(tx)`; :112 `listOfficialBlackouts(auth)`
- :120 `listOfficialBlackout(auth, officialId): Promise<Pick<OfficialBlackoutRow, "date" | "note">[]>`
- :139 `setOfficialBlackout(auth, officialId, date: string, note?: string | null): Promise<Pick<OfficialBlackoutRow, "date" | "note">>`
- :154 `deleteOfficialBlackout(auth, officialId, date): Promise<void>`
- :181 `listOfficialBusyElsewhere(auth): Promise<OfficialBusyRow[]>`
- :205 `inviteOfficial(auth, officialId, email, origin): Promise<{ official, claim, secret, emailSecret, person_name, org_name, outboxId }>` - creates an official-lane person when none is linked
- :255 createOfficial(auth, input: CreateOfficialInput); :268 `patchOfficial(auth, id, patch: PatchOfficialInput): Promise<OfficialRow>`
- :288 `deleteOfficial(auth, id): Promise<void>` - the person stays
- :299 importOfficials; :637 patchFixtureOfficials; :801 refreshOfficialsCache; :377, :511, :550, :855, :881 auto, apply, sourcing

### U/official-marks.ts
- :25 MarkSummary; :60 `putMark(auth, fixtureOfficialId, input: { mark: number; comment?: string }): Promise<void>`; :79 deleteMark; :85 `orgMarksSummary(auth, officialId): Promise<MarkSummary>`; :120 `myMarksAverage(userId)`

### Routes
| Route | Methods, body |
|---|---|
| API/officials/route.ts | GET; POST CreateOfficial (cookie org) |
| API/officials/[id]/route.ts | GET; PATCH PatchOfficial (role_keys min 1; max_per_day positive int or null); DELETE |
| API/officials/[id]/availability/route.ts | GET; POST OfficiatingBlackoutInput { date, note? } (`schemas/officiating.ts:25`); DELETE ?date= |
| API/officials/[id]/invite/route.ts | POST { email } |
| API/officials/[id]/marks-summary/route.ts | GET |
| API/officials/import/route.ts | POST multipart (cookie org, no screen) |
| API/fixture-officials/[id]/mark/route.ts | PUT PutMarkBody (`schemas/seeding-discipline.ts:186`); DELETE |
| API/fixtures/[id]/officials/route.ts | PATCH |

Schemas `schemas/clubs.ts`: CreateOfficial :169, PatchOfficial :181.

### Components
- `V2/officials-directory-panel.tsx:20` DirectoryOfficial (no person_id); :31 `OfficialsDirectoryPanel({ officials, canEdit, rolesMultiAllowed, viewerPlan })`; mounts MarksSummaryBlock :224, OfficialInviteForm :226, RoleChipPicker :290 and :328. Shows max_per_day, never edits it.
- `V2/officials-shared.tsx`: :14 initials; :24 avatarColor; :30 OfficialAvatar; :51 `OfficialInviteForm({ officialId: string; initialEmail: string | null; onClose: () => void })`; :162 `nextOfficialRoles(current: string[], role: string, multiAllowed: boolean): { roles: string[]; blocked: boolean }` (never drops the last role); :184 `RoleChipPicker({ value: string[]; onChange; suggestions: string[]; multiAllowed: boolean; viewerPlan })`
- `S/components/officials/marks-summary-block.tsx:24` `MarksSummaryView({ summary: MarkSummaryData })`; :54 `MarksSummaryBlock({ officialId: string; viewerPlan })`
- `S/lib/official-roles.ts` `ALL_OFFICIAL_ROLES: string[]`, `officialRolePreset(sportKey?)`

### Assignments keyed on one official: none exists on the org side
Searched `fixture_officials` in all non-test files of apps/web/src and read the hits. Nearest:
- `U/me-officiating.ts:98` `getMyOfficiating(userId)` - keyed on the user, cross-org, superuser client
- `S/app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/schedule/page.tsx:198` - by division (grep)
- `U/schedule/conflicts.ts` ~:378-396 - blocked date against assignment (`warn.official_unavailable`; org time zone; response accepted or pending)
- `U/officials-ai.ts:638-658` - existing per-day count against max_per_day (grep)

### Tables
- `db/migration/jul3/V243__officials.sql:8` officials (role_keys jsonb not null default ["referee"], no non-empty check); :22 fixture_officials (PK fixture_id, role_key, official_id; V294 adds id; V284 adds response columns)
- `V284__official_onboarding.sql:28` official_availability (forced RLS :40-42; app_user write grants in V391); V294 official_marks
- V319 lines 26-29 set `officials.roles_multi` true for all four plans; no later migration touches it. The server does not check it on create or patch: `assertRolesAllowed`, named in the picker's comments, exists only in comments. Only `U/officials-ai.ts:1197` reads the feature (grep).

### What #1431 changed here
`U/officials.ts`: busy time uses each stage's match length (DEFAULT_MATCH_MINUTES removed); the day and notice zone are the organisation's only. `V2/officials-panel.tsx` (division screen): kick-off in the organisation's zone. The Directory officials panel, routes, roles, availability, invites and marks were not touched.

---------------------------------------------------------------------
## E. Venues and courts

### U/venues.ts
- :51-58 error codes; :64 VenueRow; :74 CourtRow
- :85 `CourtHoursRange { weekday (0 = Sunday), open_min, close_min }`; :93 `CourtException { date, closed, open_min | null, close_min | null }`
- :100 CourtWithCalendar; :105 VenueWithCourts; :121-131 input schema aliases
- :167 `PutCourtCalendarInput = { hours: max 200, default []; exceptions: max 500, default [] }`
- :180 normalizeTags; :201 assertNoHoursOverlap
- :272 `listVenues(auth, opts: { includeArchived?: boolean } = {}): Promise<VenueWithCourts[]>` - the ONLY read: no single-venue, single-court or calendar GET
- :325 `createVenue(auth, input: CreateVenueInput): Promise<VenueRow>`; :337 patchVenue; :370 deleteVenue (409 when it has courts); :418 archiveVenue; :456 unarchiveVenue (venue only)
- :479 `createCourt(auth, venueId: string, input: CreateCourtInput): Promise<CourtRow>` - no hours; :514 patchCourt; :555 deleteCourt; :582 archiveCourt; :610 unarchiveCourt
- :773 `putCourtCalendar(auth: AuthCtx, courtId: string, input: PutCourtCalendarInput): Promise<{ court_id: string; hours: CourtHoursRange[]; exceptions: CourtException[]; strandedFixtureCount: number; newlyStrandedFixtureCount: number }>` - deletes and reinserts ALL of the court's court_hours and court_exceptions in one transaction. Both fields default to [], so omitting `exceptions` wipes them. Stranded counts come after commit, one court at a time (`strandedFixtureIdsFor` :712, private).

### Routes (all requireOrgAuth on the path's org id)
| Route | Methods, body |
|---|---|
| API/orgs/[id]/venues/route.ts | GET ?archived=1; POST CreateVenue |
| .../venues/[venueId]/route.ts | PATCH PatchVenue; DELETE |
| .../venues/[venueId]/archive/route.ts | POST; DELETE |
| .../venues/[venueId]/courts/route.ts | POST CreateCourt |
| API/orgs/[id]/courts/[courtId]/route.ts | PATCH PatchCourt; DELETE |
| .../courts/[courtId]/archive/route.ts | POST; DELETE |
| .../courts/[courtId]/calendar/route.ts | PUT PutCourtCalendarInput |

Schemas `schemas/org-admin.ts`: CreateVenue :164, PatchVenue :172, CreateCourt :174, PatchCourt :180, PutCourtCalendar after.

### Tables, `db/migration/deltas/V367__venues_and_courts.sql`
- :46 venues; :76 courts (unique active name :97)
- :114 `court_hours` (court_id, org_id, weekday, open_min, close_min; PK court_id, weekday, open_min)
- :136 `court_exceptions` (court_id, org_id, date, closed, open_min, close_min; PK court_id, date). Openings and closures are both rows here; one window at most per date; no reason or note column.

### Components and hours logic
- `V2/venues-panel.tsx` (1015 lines): types CourtHours, CourtException, Court, Venue; filterVenuesByArchived, filterCourtsByArchived, copyHoursToAllDays, hasHoursOverlap, hasInvalidRange, rankTagsByCount; :173 `VenuesPanel({ venues, orgId, canEdit })`. Private: AddVenueForm, VenueCard, AddCourtForm, CourtRow, DayHoursBar, WeekdayRow, ExceptionsEditor, CourtCalendarEditor. Archived control = a "Show archived" checkbox.
- The one availability rule: `usableWindows` in `@seazn/engine/scheduling/court-windows`. Zero hours rows = open all day, every day; a closure date still closes that date.
- `U/court-candidates.ts` ~:205 `resolveCourtCalendars(tx, courtIds): Promise<CourtCalendar[]>`
- `S/lib/match-day/closure.ts`: closureOf :35, closureAtClock :56, closedNow :64, closureWarning :77
- `V2/shared/time-options.ts`: :31 `TIME_STEP_SECONDS = 900` (quarter hour, the DateTimeField default); `minutesOfDay(hhmm: string): number | null`; `hhmmOfMinutes(minutes: number): string` (clamps at 23:59, so 24:00 does not round-trip); :66 `steppedTimes(stepSeconds?)`; :90 `quarterHours(): string[]`
- Organisation zone: `S/server/venue-tz.ts`; `S/lib/tz.ts:46` `resolveVenueTz(orgTz: string | null | undefined): string`; day keys `S/lib/schedule-board.ts:177` `dayKey(isoOrDate: string | Date, tz: string): string`

### What #1431 added here
- `V2/shared/court-actions.ts`: :10 CreatedCourt; :21 `createCourt(orgId, venueId, name): Promise<CreatedCourt>`; :27 `venueActionError(err, msg): string`
- `V2/shared/court-add-form.tsx:32` CourtAddForm; `V2/shared/court-picker-copy.ts:40` useCourtPickerCopy; `U/match-day-courts.ts`
- venues-panel.tsx only switched to those helpers (29 lines). venues.ts: per-stage match length and organisation zone. venue-tz.ts reads only the organisation's zone.

### Not in #1431 and not in this tree
"This week" receipt, grouped hours sentences, a new archived switch, an action menu. Dry search: `git grep -aiE "This week|thisWeek|hoursSentence|groupHours|groupedHours|hour groups|showArchived|ActionMenu|action-menu|RowMenu|KebabMenu"` over apps/web/src ts and tsx (first 60 lines shown; hits were quick-match row menus, sponsors, a discovery-cards comment), plus the #1431 diff of venues-panel.

On unmerged `feat/match-day-c6` (b3f76c2330, 53ea9bbfd0, 4120e5f57a; last 2026-11-02):
- `S/components/ui/action-menu.tsx`: `ActionMenuItem { id; label; onSelect: () => void | Promise<void>; tone?: "danger"; disabled? }`; `ActionMenu({ label: string; items: ActionMenuItem[]; testId: string; className? })`
- its venues-panel.tsx: archived switch (role="switch") ~:391; :144 searchVenues; :171 `summariseHours(hours: readonly CourtHours[], labels: HoursLabels): string | null` - runs of adjacent equal days, "Hours vary by day" past two groups; :202 `courtSummary(court, labels): string`. This is the nearest thing to "hour groups in words"; it starts the week on Sunday.
- 14 strings per locale (`venues.filter.*`, `venues.header.*`, `venues.menu.actionsFor`, `venues.court.summary.*`); test `venues-panel-collapse.test.tsx`
- No "This week" receipt found there (searched its v2 venue files, components/ui, lib hour and court files).

### #1431 against the design's sentences
None is contradicted. `"Today" uses the organisation's timezone. Venues have none.` is reinforced. "A new court is offered the shared week." is incomplete: see finding 6.

---------------------------------------------------------------------
## F. Landing, nav, links, tests

### Page
`S/app/o/[orgSlug]/directory/page.tsx`: TABS :30 (players, clubs, officials, venues); requireOrgPage with tail "/directory" :46; unknown tab falls to players :49; tab links :71; PlayersTab :118; ClubsTab :181; OfficialsTab :216; VenuesTab :249 (always includeArchived: true). Mounts: DuplicatesPanel :144, PersonsPanel :155, ClubsTeamsList :189, OfficialsDirectoryPanel :226, VenuesPanel :255.

### Nav
`S/components/nav.tsx` `Nav({ orgSlug })`; Directory is a plain link, href :237 (block :236-243). Existing dropdown patterns: `S/components/help-menu`, `S/components/account-menu`.

### Address builders
- `S/lib/routes.ts:50-51` orgDirectory(org, tab?)
- `S/components/use-org-paths.ts:19-22` `useDirectoryHref(tab?: string): string`
- `S/lib/players-list.ts:47` playersHref (built on orgDirectory at :56)

### Every internal link, non-test
| Target | file:line |
|---|---|
| Directory root | S/components/nav.tsx:237; S/app/directory/page.tsx:11 (redirect, keeps the query) |
| players | S/app/people/page.tsx:8; S/app/players/page.tsx:8; S/lib/players-list.ts:56; V2/persons-panel.tsx:78, 172, 360, 366; V2/players-filter-bar.tsx:57, 66, 84, 114; V2/players-pager.tsx:35, 51 |
| clubs | S/app/clubs/page.tsx:8; S/app/clubs/[id]/page.tsx:50; V2/club-hub/overview-tab.tsx:82 (used :431) |
| officials | V2/officials-panel.tsx:126 (used :264) |
| venues | V2/schedule-board.tsx:877 (used :1851); V2/shared/court-multi-picker.tsx:338 (used :418, :596) |
| /clubs/{id} | V2/clubs-teams-list.tsx:132 (push), :244 (href); S/app/clubs/[id]/page.tsx:77 (own tabs) |
| any tab | S/app/o/[orgSlug]/directory/page.tsx:71 |
| robots | S/app/robots.ts:20 |

`players-filter-bar.tsx:114` tests a clicked link with `startsWith(playersHref(orgSlug, {}))`, so it depends on the address shape.

### Unit tests that pin these addresses
- `S/app/__tests__/tab-strips-scrollable.test.ts:15` reads the directory page's source and requires a `<nav className="...">` with scroll-x and whitespace-nowrap
- `S/app/o/[orgSlug]/directory/__tests__/`: streaming-tab-removed.test.tsx:46, 68, 97; players-tab-query.test.tsx
- `S/app/streaming/__tests__/legacy-redirects.test.ts:49-60`
- `S/components/__tests__/`: nav-sponsors.test.tsx:119-130, 203; nav-streaming.test.tsx:74-220
- `V2/__tests__/`: division-builder-schedule-seed :269, schedule-board-auto-issue :146, players-filter-bar :13, 111, players-list-panel :19, directory-empty-states
- `V2/shared/__tests__/court-multi-picker.test.tsx:360`; `V2/club-hub/__tests__/overview-tab-delete.test.tsx:188, 215`
- `S/lib/__tests__/`: org-path-hrefs.test.ts:20-21, players-list.test.ts:32-33, breadcrumb-chain.test.ts:40, 55

### e2e that open a Directory or club address (apps/web/e2e/)
clubs, directory-labels, directory-players-list, entrant-rename, funnel, gallery.capture.ts, mobile/organiser-console, mobile/setup-fixture, navigation, official-marks-reports, officials-directory, person-merge, person-rename-directory, team-squad (/clubs/{id}), ui-system (/clubs/{id}), venues, youtube-streaming.shots. Helper: directory-kit.ts. By name only: court-picker-venue-qualified, officials-import-cap, plan-limits, org-time-zone-note.
Walkthroughs (e2e/walkthrough/): capture-phone, directory-clubs-import-limits, directory-officials-roles, directory-player-identity, directory-venues-courts, entrant-rename-walkthrough, scheduling-officials-handoff, streaming-destinations, competitions-home (nav link only). By name only: directory-import-paywall-preview.
Smoke: scripts/smoke/suites/i18n.ts:60 (/directory), clubs.ts, importCapAtCommit.ts. Also scripts/seed-showcase.ts.

### Help and images
- `apps/web/content/help/`: directory/clubs-and-teams, entrants/kinds, entrants/team-badges-and-bulk-enrolment, getting-started/add-entrants, players/find-duplicates, players/invite-to-claim, players/merge-players, players/undo-a-merge, scheduling/board, scheduling/constraints, scheduling/official-marks, scheduling/officials, scoring/scorer-role. No blog file contains "Directory".
- `apps/web/public/help/`: directory/club-teams-tab.webp; players/ duplicates-panel, invite-window, merge-dialog, recent-merges .webp; scheduling/ official-marks, officials, officials-panel .webp (names only, not viewed)

---------------------------------------------------------------------
## G. Migrations and registration of new things

- New files: `db/migration/deltas/`. Highest here: V592__users_signed_up_at.sql.
- **V593 is taken twice on pushed branches**: `V593__entrants_status_before_departure.sql` (fix/p1-g9-p2-a-wrong-data, ffe696babf) and `V593__org_name_unconfirmed.sql` (feat/org-name-banner, 3d025de725).
- Org-scoped table with forced RLS: `db/migration/deltas/V349__person_merges.sql:45-50` (enable, force, tenant policy, grant) is the closest model. Recent: `V576__w7a_fixture_absences.sql` (separate read and write policies). Also V367:126-130.
- `S/server/__tests__/rls-coverage.test.ts:57-81` and `scripts/check-rls.ts` read the live schema: every table with an org_id column needs RLS enabled, forced, and a policy. No list to register in; a table WITHOUT org_id is skipped silently. Exemptions: `scripts/rls-exempt.ts:23` SUPERUSER_ONLY.
- Indexes for name search: none on persons, teams or officials names; each has an org_id index (V204:16, V254:48, V243:19). clubs has a unique (org_id, coalesce(external_ref, folded name)) at V242:19. fixture_officials has an official_id index (V243:31), persons a (org_id, lane, lower(email)) one (V386:49).
- New v1 routes must be declared in two places:
  - `S/server/api-v1/openapi.ts` ROUTES; `S/server/api-v1/__tests__/openapi-coverage.test.ts:33` requires an exact match with the route files on disk
  - `S/server/api-v1/key-scopes.ts`: the allow list (persons and officials :228-250, venues and courts :253-266) or `NEVER_KEY_ROUTES` :358 (claims :535-538, official invite :548, club contacts :563-566, marks :578-580, merge and duplicates :606-609). `__tests__/key-scopes.test.ts` enumerates route files against it (test titles and the header comment read, body not).
  - A static segment beside an id is matched by the id rule (`GET /persons/duplicates` by `GET /persons/:id`), per the comment at :631.

---------------------------------------------------------------------
## Not verified
- page-auth-rename-tail.test.ts past line 70; key-scopes.test.ts body
- About 50 e2e specs that matched the loose search once, possibly only by importing directory-kit
- Marketing demos and marketing screenshots of the Directory
- Entries marked (grep)
- Nothing was run: no tests, builds, type checks or browser
