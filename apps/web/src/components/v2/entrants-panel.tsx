"use client";

// Entrant & roster management (PROMPT-15 task 1): persons picker, CSV import,
// position/role assignment from the module catalog, withdraw/seed.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { entrantKindCap } from "@seazn/engine/sport";
import type { EffectiveEntrantModel, EntrantKind } from "@seazn/engine/sport";
import { api } from "@/lib/client";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { resolveEntrantBadge } from "@/lib/entrant-badge";
import { inTheField } from "@/lib/entrant-field";
import { entrantNounOf } from "@/lib/standings-display";
import { LIST_PAGE_SIZE, nextPageSize, visibleRows } from "@/lib/visible-rows";
import { Search, X } from "lucide-react";
import { duplicateOrdinals, entrantCountLine, type DuplicateOrdinal, type EntrantRoomFigures } from "@/lib/entrant-count-line";
import { planCsvImport, type CsvRow } from "@/lib/entrants-csv-plan";
import { ENTRANT_NAME_MAX, rosterDerivedName } from "@/lib/entrant-roster-name";
import { asDuplicateName, duplicateNameFrom, isDuplicateName, type DuplicateName } from "@/lib/entrant-name-key";
import { DuplicateNameWarning } from "@/components/v2/duplicate-name-warning";
import { nameFieldCommit, nameFieldEnterCommits } from "@/lib/inline-name-edit";
import { cleanPersonName, findPersonByName } from "@/lib/person-name";
import { PAIR_SEATS, pairChipList } from "@/lib/pair-chip-list";
import { NewPlayerDialog, type NewPlayerNote } from "@/components/v2/new-player-dialog";
import { uploadPersonPhoto, type PersonDraft } from "@/components/v2/person-form";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { useConfirm } from "@/components/ui/confirm-provider";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { lichessRefusalText } from "./entrants-lichess-refusal";
import { onlineEntrantCapText } from "./online-entrant-cap-refusal";
import { ONLINE_PACKAGE_CODES } from "@/lib/online-chess-package";
import Link from "@/components/ui/console-link";
import type { MessageKey } from "@/lib/messages";
import { SuspensionChip } from "@/components/discipline/suspension-chip";
// RS007/V380 — the SAME organiser-facing category/age-band derivations the
// registration hub's row card uses (registration-hub-division-row.tsx),
// reused here rather than re-implemented: both are the SAME audience
// (organiser console) reading the SAME `divisions` columns.
import {
  resolveDivisionCategory,
  deriveAgeBand,
  type DivisionCategoryValue,
} from "@/components/registration-hub-row-derive";
// RS011: `requiresDob`/`requiresGender` are the CLIENT-safe half of the same
// evaluator the server-side gate enforces (`@/lib/registration-rules`,
// re-exported verbatim by `server/usecases/registration-eligibility.ts`) —
// reused here to decide when a member row's missing dob/gender is worth an
// amber chip, never a second rule. `EligibilityIssue` is the dialog's own
// violation shape.
import { requiresDob, requiresGender, type EligibilityIssue } from "@/lib/registration-rules";
import { EligibilityOverrideDialog } from "@/components/v2/eligibility-override-dialog";
import { disqualifyConfirmBody, type ConsequenceState } from "@/components/v2/withdrawal-consequence";
import { WithdrawalEffect } from "@/components/v2/withdrawal-effect";
import type { WithdrawalPreview } from "@/lib/withdrawal-consequence";
import { swissDoorRefusalText } from "@/lib/swiss-door-refusal";
import {
  swissFinishConfirm,
  swissFinishedNotice,
  swissFinishNotReadyText,
  swissFinishPlanOf,
  type SwissFinishAnswer,
  type SwissFinishPlan,
} from "@/lib/swiss-finish-plan";
import { americanoLateJoinNotice, type AmericanoLateJoin } from "@/lib/americano-late-join-notice";
import { americanoErrorText } from "@/lib/americano-error";
import { entrantAddKindRefusalText } from "@/lib/entrant-kind-refusal";
import { lateEntryNotice, lateEntryNoticeText, luckyLoserNotice, reinstateReplyNotice, type LateEntryNoticeLine } from "@/lib/swiss-late-entry-notice";
import { knockoutRefusalText } from "@/lib/knockout-refusals";
import { knockoutLateNoteKey } from "@/lib/open-entry-stages";
import { isRoundRobinRefusalCode, lateEntryRefusalText } from "@/lib/roundrobin-refusals";
import type { LateEntryResult } from "@/server/api-v1/schemas";
import type { TableLatePools } from "@/server/usecases/table-desk";
import { poolPickerShown, TableLatePoolSelect } from "@/components/v2/table-late-pool-select";

/** RS007/V380 — the division columns this panel badges above the roster.
 *  Replaces the retired jsonb `eligibility` array (a `Record<string,
 *  unknown>[]` of `{kind:"age"|"gender"|"custom", ...}` rules) — division
 *  eligibility has been ONE representation (category/age_min/age_max/
 *  eligibility_note) since V380; there is no second shape left to carry. */
export interface EntrantsPanelEligibility {
  category: string | null;
  age_min: number | null;
  age_max: number | null;
  eligibility_note: string | null;
}

// Reuses the registration hub row's own category vocabulary (same
// organiser audience) — "open" is deliberately absent, matching that row's
// own "no restriction set, no badge" precedent (see eligibilityBadges below).
const ENTRANT_CATEGORY_KEY: Record<Exclude<DivisionCategoryValue, "open">, MessageKey> = {
  mens: "reg.hub.row.category.mens",
  womens: "reg.hub.row.category.womens",
  mixed: "reg.hub.row.category.mixed",
};

// Shared entrant-kind labels — reuse the same catalog keys the Settings tab
// uses so "Individual / Pair / Team" read identically across the console.
const ENTRANT_KIND_LABEL: Record<EntrantKind, MessageKey> = {
  individual: "divset.entrants.kind.individual",
  pair: "divset.entrants.kind.pair",
  team: "divset.entrants.kind.team",
};

/** The entrant STATUS enum, as `V212__entrants.sql` declares it. Its own keys,
 *  deliberately NOT `reg.hub.registrants.status.*`: that is a different enum
 *  (pending / paid / waitlisted / expired / rejected) which merely shares two
 *  names, and one key serving two domains breaks whoever changes one of them.
 *  The WORDING is pinned to the registrants table where the two overlap —
 *  `entrants-panel-enum-i18n.test.tsx` holds that to locale by locale. */
const ENTRANT_STATUS_LABEL: Record<"registered" | "confirmed" | "withdrawn" | "disqualified", MessageKey> = {
  registered: "entrants.status.registered",
  confirmed: "entrants.status.confirmed",
  withdrawn: "entrants.status.withdrawn",
  disqualified: "entrants.status.disqualified",
};

/** The catalogue key for a stored enum value, or `undefined` when the column
 *  holds something these maps have never heard of — a status the schema gains
 *  after this file, most likely. The callers then print the STORED VALUE:
 *  `t()` answers a miss with the key PATH, so the do-nothing option would show
 *  a customer "entrants.status.suspended", and an empty cell would hide a real
 *  state altogether. `Partial` because the index signature is otherwise a lie
 *  — nothing constrains what the API hands us. */
function labelKeyFor(map: Record<string, MessageKey>, value: string): MessageKey | undefined {
  return (map as Partial<Record<string, MessageKey>>)[value];
}

/** G5 #216: an entrant as the organiser's table and dialogs name it - "Gold Stars (2 of 2)" when another entrant still in the field holds
 *  the same name (`duplicateOrdinals`), the plain name otherwise. For SAYING a name only: the Name field and every write keep the stored one. */
function entrantLabel(
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
  name: string,
  ordinal: DuplicateOrdinal | null | undefined,
): string {
  return ordinal ? msg("entrants.row.duplicateOrdinal", { name, n: ordinal.n, total: ordinal.total }) : name;
}

interface PositionGroup {
  key: string;
  name: string;
}
interface RoleSpec {
  key: string;
  name?: string;
}
interface EntrantRow {
  id: string;
  kind: string;
  team_id: string | null;
  display_name: string;
  seed: number | null;
  status: string;
  badge_url: string | null;
}
interface TeamOption {
  id: string;
  name: string;
  short_name: string | null;
  club_name: string | null;
  club_short_name: string | null;
  logo_path: string | null;
  latest_entrant_id: string | null;
  squad_count: number;
}
interface Member {
  person_id: string;
  full_name: string;
  // RS011: rides along from withMembers (entrants.ts) so the roster editor
  // can show a MISSING_DOB/MISSING_GENDER chip against the division's own
  // requiresDob/requiresGender — never exposed publicly.
  dob: string | null;
  gender: string | null;
  squad_number: number | null;
  default_position_key: string | null;
  is_captain: boolean;
  roles: string[];
}
interface Person {
  id: string;
  full_name: string;
  dob: string | null;
  gender: string | null;
  /** When the person was added (`GET /persons` returns it): the pair picker's "recently added" order. */
  created_at: string;
}
interface DivisionRosterRow {
  person_id: string;
  entrant_id: string;
  entrant_name: string;
  /** `individual`: the person's own entry, said as "already entered", never "on <their own name>". */
  entrant_kind?: string;
}

interface Props {
  divisionId: string;
  /** Online Chess credits (spec 2026-11-23 §7.6): where the organiser changes the division's size - the Fixtures tab, where the size select and the
   *  pay line are. Offered beside the "size is full" refusal only. Null/absent (a reader who may not pay): the sentence stands alone. */
  changeSizeHref?: string | null;
  entrants: EntrantRow[];
  /** entrant id → resolved badge URL (own badge → team logo → club crest),
   *  from listEntrantLogoUrls. The rows fall back to this when the entrant
   *  has no badge of its own — without it a squad-seeded team entrant showed
   *  a bare monogram even though its club crest existed. */
  logoUrls?: Record<string, string | null>;
  canEdit: boolean;
  positionGroups: PositionGroup[];
  roles: RoleSpec[];
  /** Is the entrant list closed? Mirrors `createEntrants`'s own guard via
   *  `lib/open-entry-stages.ts`. When true the Add-entrant form is not
   *  rendered at all: it was a dead control on every started tournament, and
   *  the Start dialog has already promised the organiser it would be gone. */
  rosterLocked?: boolean;
  eligibility: EntrantsPanelEligibility;
  /** Effective entrant model (sport default merged with any config.entrants
   *  override) — decides which kinds the add form offers and whether the
   *  roster editor shows squad numbers / captain. */
  entrantModel: EffectiveEntrantModel;
  /** Active suspensions per entrant id (SPEC-1) — red chip on the entrant row.
   *  Empty/absent for non-entitled orgs or non-card sports. */
  suspensions?: Record<string, { personName: string; remaining: number }[]>;
  viewerPlan: ViewerPlan;
  /** The organiser's entrant-limit strip (plan limits PR 2, B4), built by the page from the notice it read: close to the limit, at it,
   *  who is waiting. A slot, not a read: this panel computes nothing about plans. Organiser screens only (it renders for `canEdit`). */
  capNotice?: ReactNode;
  /** G5 #60: the figures behind the count line's "room for N more" - the door's cap and the places held, as the page read them for the strip
   *  above (`planCapNoticesFor`). Absent or null (nothing could be read, or a viewer): the line says how many are in and no more. */
  capFigures?: EntrantRoomFigures | null;
  /** The division's own status column (`divisions.status`) — gates the
   *  hard-delete action, which the server only allows pre-`setup` exit
   *  (entrants.ts's `deleteEntrant`). Withdraw remains available always. */
  divisionStatus: string;
  /** G5 #59 (owner D1): after Start, the ids of the entrants the server would still delete outright - a league, group or Swiss entrant that no
   *  recorded match holds (`removableEntrantIds`, the delete's own read). Each such row's opened card offers "Remove (added by mistake)"; absent or
   *  empty offers nothing. Never worked out here: the screen offers only what the server says it accepts. */
  removableIds?: readonly string[];
  /** W3 T10 — set when the division has started and holds a running ROOT Swiss (`divisionTakesSwissLateEntry`): an
   *  entrant added here joins it late, so the form says so, and the add's answer (`late_entry`, T9) is read back
   *  as the late-entry notice. `openOnlineRounds` are the (stage, round) keys already opened for online play
   *  (`roundKey`, `${stageId}:${round}`): a bye taken in one owes the pair an invite. Absent ⇒ an ordinary add. */
  swissLateEntry?: { openOnlineRounds: readonly string[] } | null;
  /** W4 T19 (X-LE-3; `divisionTakesKnockoutLateEntry`) — set when the division has started and its entry stage is a root
   *  knockout still running: an entrant added here takes a free place in round 1 (a bye or a withdrawn player's place) or
   *  is refused by name, so the form says so. The same add form and the same notice as a Swiss's — never a second form. */
  knockoutLateEntry?: boolean;
  /** W6 Task 10: the kind of that root knockout (`divisionTakesKnockoutLateEntry`'s stage): the note says "double elimination" and the
   *  winners' bracket where it is one, so the sentence is never false for the format (`knockoutLateNoteKey`). Absent: a knockout's. */
  knockoutLateKind?: string;
  /** W5 T23 (X-CU-7, X-CU-11; R24 pick 1A) — set when the division has started and its entry stage is a root league or group still
   *  running with its fixtures drawn (`readTableLatePools`): an entrant added here joins it late and plays catch-up matches, so the
   *  form says so; a group of several pools adds the Group field (default the smallest), sent as `late_entry_pool`. */
  tableLateEntry?: Pick<TableLatePools, "kind" | "pools" | "defaultKey"> | null;
  /** W7a app PR B Task 10 (R24 pick 6 "A"; RB7-O5, O6): set when the division's americano or mexicano session is drawn (`readAmericanoLateJoin`):
   *  an add redraws an americano's unstarted rounds, or a mexicano's round 1 before Start, to seat the player, so the form says which rounds
   *  before saving and the button reads "Add and redraw". "mexicano": started, so its next draw takes the joiner and nothing is redrawn (the
   *  form only asks for one person). Absent: an ordinary add. */
  americanoLateJoin?: AmericanoLateJoin | null;
  /** Owner 2026-12-08: the division has an americano or mexicano stage, which seats people - the add waits for a player. */
  rotatesPlayers?: boolean;
}

/** The late-entry answers on a create's response: the POST answers one row for an object body, an array for a batch. */
function lateEntryResultsOf(created: unknown): { results: LateEntryResult[]; names: Record<string, string> } {
  const rows = (Array.isArray(created) ? created : [created]) as {
    id?: unknown;
    display_name?: unknown;
    late_entry?: LateEntryResult;
  }[];
  const results: LateEntryResult[] = [];
  const names: Record<string, string> = {};
  for (const row of rows) {
    if (row === null || typeof row !== "object") continue;
    if (typeof row.id === "string" && typeof row.display_name === "string") names[row.id] = row.display_name;
    if (row.late_entry) results.push(row.late_entry);
  }
  return { results, names };
}

// Load the whole org persons directory once (cursor-paged) — org rosters are
// small; the picker filters locally.
async function loadAllPersons(): Promise<Person[]> {
  const all: Person[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i++) {
    const url: string = cursor
      ? `/api/v1/persons?limit=100&cursor=${encodeURIComponent(cursor)}`
      : "/api/v1/persons?limit=100";
    const page: { items: Person[]; nextCursor: string | null } = await apiV1(url);
    all.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return all;
}

/** The Entrants tab's search words by the noun of who is competing (`entrantNounOf`): the box and the line under a search that found nobody. */
const ENTRANT_SEARCH_LABEL = {
  team: "entrants.search.labelTeam",
  player: "entrants.search.labelPlayer",
  pair: "entrants.search.labelPair",
  entrant: "entrants.search.labelEntrant",
} as const satisfies Record<ReturnType<typeof entrantNounOf>, MessageKey>;
const ENTRANT_SEARCH_NONE = {
  team: "entrants.search.noneTeam",
  player: "entrants.search.nonePlayer",
  pair: "entrants.search.nonePair",
  entrant: "entrants.search.noneEntrant",
} as const satisfies Record<ReturnType<typeof entrantNounOf>, MessageKey>;

export function EntrantsPanel({
  divisionId,
  changeSizeHref = null,
  entrants,
  logoUrls,
  canEdit,
  positionGroups,
  roles,
  eligibility,
  entrantModel,
  suspensions = {},
  rosterLocked = false,
  viewerPlan,
  capNotice = null,
  capFigures = null,
  divisionStatus,
  removableIds,
  swissLateEntry,
  knockoutLateEntry = false,
  knockoutLateKind,
  tableLateEntry = null,
  americanoLateJoin = null,
  rotatesPlayers = false,
}: Props) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const confirmDialog = useConfirm();
  const [persons, setPersons] = useState<Person[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Online Chess credits: the refusal on screen is "the SIZE is full" (ONLINE_SIZE_FULL), which a bigger size lifts - so it offers the way there.
  const [sizeFull, setSizeFull] = useState(false);
  const [paywallFeature, setPaywallFeature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // W3 T10 — the late-entry notice for the LAST add (replaced by the next one, cleared by a refusal).
  /** BUG 6: the names the last CSV batch left the division holding more than once. */
  const [csvDuplicates, setCsvDuplicates] = useState<string[]>([]);
  /** G5 #328: what the last CSV import did, said under the form - how many it added and which names it left out. */
  const [csvNote, setCsvNote] = useState<{ added: number; skipped: string[] } | null>(null);
  const [lateNotice, setLateNotice] = useState<LateEntryNoticeLine[]>([]);
  // W5 T23 (X-CU-11): the Group a late add joins — the organiser's pick, else the server's own default (the smallest pool).
  const [latePool, setLatePool] = useState<string | null>(null);
  const latePools = tableLateEntry?.pools;
  const pooledLateEntry = poolPickerShown(latePools);
  const latePoolValue = latePool !== null && latePools?.some((p) => p.key === latePool) ? latePool : (tableLateEntry?.defaultKey ?? latePools?.[0]?.key ?? "");
  // W4 T19 — what the LAST Reinstate / Withdraw / Disqualify did to a started knockout (how a reinstated player rejoins it;
  // the lucky loser who took a withdrawn qualifier's seat). Its own line, drawn whether or not the add form is: a lucky
  // loser seats in a FED knockout, whose division's roster is locked and has no add form at all.
  const [departureNotice, setDepartureNotice] = useState<LateEntryNoticeLine[]>([]);
  // W3 T12 Phase 2 — the recovery on a SWISS_NO_ROUND_LEFT refusal: the Swiss its details name, while the server says
  // "Add a round" goes through there (`canAddRound`, ruling C11); and the round it added, said until the next add.
  const [addRoundFor, setAddRoundFor] = useState<string | null>(null);
  const [roundAdded, setRoundAdded] = useState<number | null>(null);
  // W3 T13 — and "Finish the Swiss now", the other recovery it offers while the server says Finish goes through there
  // (`canFinish`, THE Finish predicate, with its plan); the round it finished after, said until the next add.
  const [finishFor, setFinishFor] = useState<{ stageId: string; plan: SwissFinishPlan } | null>(null);
  // W3 T13: what the Finish answered, said (Fix round 1, reviews m5, m6: whether the stage completed, and the slots freed).
  const [swissFinished, setSwissFinished] = useState<string | null>(null);
  // Names typed into a free tool, carried by the /start draft that built THIS event (never another one). Offered while
  // the division is empty; a failed read offers nothing.
  const [toolNames, setToolNames] = useState<string[]>([]);
  const namesOfferable = canEdit && !rosterLocked && entrants.length === 0;
  const toolNamesUrl = `/api/funnel/names?division=${divisionId}`;
  useEffect(() => {
    if (!namesOfferable) return;
    let active = true;
    api<{ names: string[] }>(toolNamesUrl)
      .then((r) => {
        if (active) setToolNames(r.names);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [namesOfferable, toolNamesUrl]);
  // Added or dismissed: forgotten on the server too. A failed delete only means they are offered again on an empty tab.
  const forgetToolNames = () => {
    setToolNames([]);
    void api(toolNamesUrl, { method: "DELETE" }).catch(() => {});
  };
  // Club facet (Jul3/01 §8): filter entrants by parent club. Hidden when the
  // org has no clubs (or the clubs list is not readable on this plan).
  const [clubs, setClubs] = useState<{ id: string; name: string }[]>([]);
  const [clubFilter, setClubFilter] = useState("");
  const [clubEntrantIds, setClubEntrantIds] = useState<Set<string> | null>(null);
  // Existing-team enrollment (unified Add Entrant): the org's teams, for the
  // picker. Empty for orgs that never imported — the form then shows only the
  // "new entrant" mode, exactly as before.
  const [teams, setTeams] = useState<TeamOption[]>([]);
  // Division-wide (person → entrant) map. UI5 item 3: one person, one team per division - the pickers list a held person
  // greyed ("On <team>"), after the free ones, and never seat them, and a roster that still holds one cannot save. The server
  // refuses the same rows (`divisionRoster` and the write share one predicate).
  const [rosterIndex, setRosterIndex] = useState<DivisionRosterRow[]>([]);
  // Bumped after every mutation to force a roster-map refetch.
  const [rosterBump, setRosterBump] = useState(0);

  // New player's duplicate check is only as good as the list it checks: it stays off until Players has loaded. A
  // failed load says so under New player, with a Retry (review m1), instead of leaving it silently off.
  const [personsLoad, setPersonsLoad] = useState<"loading" | "ready" | "failed">("loading");
  const fetchPersons = useCallback(() => {
    loadAllPersons()
      .then((all) => {
        setPersons(all);
        setPersonsLoad("ready");
      })
      .catch(() => {
        setPersons([]);
        setPersonsLoad("failed");
      });
  }, []);
  const retryPersons = useCallback(() => {
    setPersonsLoad("loading");
    fetchPersons();
  }, [fetchPersons]);
  // G5 #171: the refusal banner is above the list and the Add card, so an add that fails far below it (the card is under the list on a
  // phone) must not be lost out of sight: the banner brings itself into view when it appears. A STABLE callback ref, so it fires when the
  // banner mounts and not on every render while it stays - a panel refresh must not pull the page back to a message already read. The
  // banner's scroll margin is the sticky site header's height token plus clearance, or "nearest" parks it under the header.
  const showError = useCallback((el: HTMLElement | null) => {
    el?.scrollIntoView({ block: "nearest" });
  }, []);

  useEffect(() => {
    fetchPersons();
    apiV1<{ id: string; name: string }[]>("/api/v1/clubs")
      .then(setClubs)
      .catch(() => setClubs([]));
    apiV1<TeamOption[]>("/api/v1/teams")
      .then(setTeams)
      .catch(() => setTeams([]));
  }, [fetchPersons]);

  const enteredTeamIds = useMemo(
    () => new Set(entrants.map((e) => e.team_id).filter((id): id is string => id != null)),
    [entrants],
  );

  // Refetch the roster map whenever the entrant set changes OR any mutation
  // runs (rosterBump) — a member added/removed on one team must clear/raise the
  // warning on the others, and entrant ids alone don't capture roster edits.
  const entrantSig = entrants.map((e) => `${e.id}:${e.status}`).join(",");
  useEffect(() => {
    apiV1<DivisionRosterRow[]>(`/api/v1/divisions/${divisionId}/roster`)
      .then(setRosterIndex)
      .catch(() => setRosterIndex([]));
  }, [divisionId, entrantSig, rosterBump]);

  const otherTeamsFor = useCallback(
    (personId: string, exceptEntrantId: string) =>
      rosterIndex.filter((r) => r.person_id === personId && r.entrant_id !== exceptEntrantId),
    [rosterIndex],
  );
  // A new entrant is no one yet: every entrant holding the person is another team.
  const heldBy = useCallback((personId: string) => rosterIndex.filter((r) => r.person_id === personId), [rosterIndex]);

  useEffect(() => {
    if (!clubFilter) return; // cleared in the select's onChange
    apiV1<EntrantRow[]>(
      `/api/v1/divisions/${divisionId}/entrants?club_id=${encodeURIComponent(clubFilter)}`,
    )
      .then((rows) => setClubEntrantIds(new Set(rows.map((r) => r.id))))
      .catch(() => setClubEntrantIds(null));
  }, [clubFilter, divisionId]);

  const visibleEntrants = clubEntrantIds
    ? entrants.filter((e) => clubEntrantIds.has(e.id))
    : entrants;

  // Task 22 (#278): above one page of entrants the list gets a search box and "Show more". The search reads the whole list (the club
  // filter's too), then the page is cut; at or below one page nothing is drawn differently.
  const longList = entrants.length > LIST_PAGE_SIZE;
  const [entrantQuery, setEntrantQuery] = useState("");
  const [entrantLimit, setEntrantLimit] = useState(LIST_PAGE_SIZE);
  // Somebody was just added (or joined): clear what was typed in the search and show the whole list, so the new row is neither filtered
  // out by the search nor left behind "Show more".
  const [entrantsWere, setEntrantsWere] = useState(entrants.length);
  if (entrants.length !== entrantsWere) {
    if (entrants.length > entrantsWere) {
      setEntrantQuery("");
      setEntrantLimit((l) => Math.max(l, entrants.length));
    }
    setEntrantsWere(entrants.length);
  }
  const entrantSearchRef = useRef<HTMLInputElement>(null);
  // The footer under the list is always mounted, so the press that draws the last rows (and removes the button) can hand focus to it
  // instead of letting it fall to the page - the standings table's rule (`PagingMore`).
  const entrantFooterRef = useRef<HTMLDivElement>(null);
  const entrantPage = visibleRows(visibleEntrants, {
    query: longList ? entrantQuery : "",
    nameOf: (e) => e.display_name,
    limit: longList ? entrantLimit : Number.POSITIVE_INFINITY,
  });
  const shownEntrants = entrantPage.rows;
  const entrantNoun = entrantNounOf(entrants.map((e) => e.kind));
  const searchingEntrants = longList && entrantQuery.trim() !== "";
  // Who has left the field (withdrawn, disqualified) among the rows the list holds: the table keeps them, the header count does not.
  const entrantsLeft = visibleEntrants.filter((e) => !inTheField(e)).length;
  const clearEntrantSearch = () => {
    setEntrantQuery("");
    setEntrantLimit(LIST_PAGE_SIZE);
    entrantSearchRef.current?.focus();
  };

  const fail = useCallback(
    (err: unknown) => {
      // W3 T12 Phase 2: every refusal decides the recovery afresh, so a later, different one never keeps a stale button.
      // ... and a bigger size is only a way out when one exists: at the largest size (`nextSize` null) the sentence says no size holds more.
      setSizeFull(err instanceof ApiV1Error && err.code === ONLINE_PACKAGE_CODES.sizeFull && err.extra.nextSize !== null);
      setAddRoundFor(
        err instanceof ApiV1Error &&
          err.code === "SWISS_NO_ROUND_LEFT" &&
          err.extra.canAddRound === true &&
          typeof err.extra.stageId === "string"
          ? err.extra.stageId
          : null,
      );
      const plan = err instanceof ApiV1Error && err.code === "SWISS_NO_ROUND_LEFT" ? swissFinishPlanOf(err.extra) : null;
      setFinishFor(plan && err instanceof ApiV1Error && typeof err.extra.stageId === "string" ? { stageId: err.extra.stageId, plan } : null);
      if (err instanceof ApiV1Error && err.code === "PAYMENT_REQUIRED") {
        setPaywallFeature(String(err.extra.feature_key ?? ""));
        return;
      }
      // UI5 item 3: a person already on another team of this division, said per person in the organiser's language from the
      // payload's names (the server's message is English-only).
      const held = err instanceof ApiV1Error ? personOnOtherTeamText(err.code, err.extra, msg) : null;
      if (held !== null) {
        setError(held);
        return;
      }
      // W3 T10 — a late add refused (no round left, the Swiss is over): said by its code in the organiser's language.
      // SWISS_NO_ROUND_LEFT names "Add a round" only when `canAddRound` says it goes through — the button under the
      // error (T12 Phase 2) — and otherwise says no more rounds fit (T12 Fix round 1, review I1). Batch-4 review I1: the
      // recovery doors below (Add a round, Finish the Swiss now) can also meet a frozen timetable or a removed match's
      // own format — said through the stage rail's ONE mapping for those writes, never the server's English.
      const door = err instanceof ApiV1Error ? swissDoorRefusalText(err.code, err.extra, msg, msgPlural) : null;
      if (door !== null) {
        setError(door);
        return;
      }
      // W4 T19 (b6a carry B3 #3): a knockout late add refused (no slot left; the knockout is filled from another stage) — said by
      // its code in the organiser's language, its placeholders filled from the envelope, never the server's English.
      const knockout = err instanceof ApiV1Error ? knockoutRefusalText(err.code, err.extra, msg) : null;
      if (knockout !== null) {
        setError(knockout);
        return;
      }
      // W5 T10 (R12): a round-robin refusal — a pair's partner changed after play has started (RR_SUBSTITUTE_PARTNER_REFUSED) — said by
      // its code in the organiser's language, the pointer to Withdraw included, never the server's English. B4 re-review N-3: a late
      // add past the format's max says it in the late add's own sentence (`lateEntryRefusalText`).
      if (err instanceof ApiV1Error && isRoundRobinRefusalCode(err.code)) {
        setError(lateEntryRefusalText(err.code, err.extra, msg, locale));
        return;
      }
      // W7a app PR B Task 10 fix round 2 (m5): an americano/mexicano late add refused by name (AMERICANO_LATE_ENTRY_NEEDS_PERSON, the
      // 32-player AMERICANO_FIELD_CAP) is said from its code in the organiser's language, never the server's English.
      const americano = err instanceof ApiV1Error ? americanoErrorText(err, msg) : null;
      if (americano !== null) {
        setError(americano);
        return;
      }
      // An online chess division is full (256 entrants, on every plan): said by its code in the organiser's language. A capacity
      // limit, not a plan one - so no upgrade gate, and never the server's English.
      const capText = err instanceof ApiV1Error ? onlineEntrantCapText(err, (key, vars) => msg(key as MessageKey, vars)) : null;
      if (capText !== null) {
        setError(capText);
        return;
      }
      // An online-play division refuses a player without a Lichess link that can play: the server's words are English
      // only, so the code is said in the organiser's language, naming the people the payload names.
      const lichess =
        err instanceof ApiV1Error
          ? lichessRefusalText(err, {
              nameOf: (personId) => persons.find((p) => p.id === personId)?.full_name,
              list: (names) => new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(names),
              plural: msgPlural,
              text: (key) => msg(key as MessageKey),
            })
          : null;
      // P2 #314: a kind the division does not take, said with where to turn it on - never the server's slug.
      setError(lichess ?? entrantAddKindRefusalText(err, msg) ?? (err instanceof Error ? err.message : "Failed"));
    },
    [persons, locale, msg, msgPlural],
  );

  /** The Name field's save. Deliberately NOT `run`: that puts the whole panel
   *  busy, and the field saves on blur, which fires on the MOUSEDOWN of
   *  whatever the organiser clicks next. Save roster, "remove" or "+ person"
   *  were then disabled before their mouseup, and the click was silently lost
   *  (review 2026-09-22, item 3). The field shows its own pending state
   *  instead. A name-only patch carries no roster, so the eligibility gate
   *  (`runGated`) cannot fire here. A name another entrant holds (BUG 6) comes
   *  back as a value the field asks about, not as the panel's error line. */
  async function saveName(entrantId: string, display_name: string, allowDuplicate = false): Promise<DuplicateName | void> {
    try {
      await apiV1(`/api/v1/entrants/${entrantId}`, {
        method: "PATCH",
        json: allowDuplicate ? { display_name, allow_duplicate: true } : { display_name },
      });
      router.refresh();
    } catch (err) {
      const held = duplicateNameFrom(err);
      if (held !== null) return { duplicateName: held };
      fail(err);
    }
  }

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setError(null);
    setPaywallFeature(null);
    setBusy(true);
    try {
      const result = await fn();
      router.refresh();
      setRosterBump((n) => n + 1); // re-pull the division roster map
      return result;
    } catch (err) {
      fail(err);
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  // RS011: the override dialog's pending state — set only while a roster
  // write is blocked on ELIGIBILITY_VIOLATION and waiting on the organiser.
  const [eligibilityGate, setEligibilityGate] = useState<{
    violations: EligibilityIssue[];
    onCancel: () => void;
    onConfirm: (reason: string) => void;
  } | null>(null);

  /** Merges an override reason into a roster-write JSON payload — absent
   *  `override` leaves the payload untouched (the field is optional on
   *  every body that takes it). */
  function withOverride(
    payload: Record<string, unknown>,
    override?: { reason: string },
  ): Record<string, unknown> {
    return override ? { ...payload, eligibility_override: override } : payload;
  }

  /** Like `run`, but for roster-writing calls (`fn` takes the override the
   *  dialog collects): on a 422 `ELIGIBILITY_VIOLATION` it opens
   *  `EligibilityOverrideDialog` instead of the generic error banner, and
   *  the returned promise resolves once the organiser cancels (→
   *  `undefined`, matching `run`'s own failure return) or a reason-carrying
   *  retry itself settles. Callers (`AddEntrantForm`, `RosterEditor`'s save,
   *  sync-from-squad) already branch on `res === undefined` the same way
   *  `run`'s callers do, so their existing success handling fires unchanged
   *  on the eventual result — a dialog round-trip is invisible to them. */
  function runGated<T>(fn: (override?: { reason: string }) => Promise<T>): Promise<T | undefined> {
    const attempt = async (override?: { reason: string }): Promise<T | undefined> => {
      setError(null);
      setPaywallFeature(null);
      setBusy(true);
      try {
        const result = await fn(override);
        router.refresh();
        setRosterBump((n) => n + 1);
        setBusy(false);
        return result;
      } catch (err) {
        setBusy(false);
        if (err instanceof ApiV1Error && err.code === "ELIGIBILITY_VIOLATION") {
          const violations = (err.extra.violations as EligibilityIssue[] | undefined) ?? [];
          return new Promise<T | undefined>((resolve) => {
            setEligibilityGate({
              violations,
              onCancel: () => {
                setEligibilityGate(null);
                resolve(undefined);
              },
              onConfirm: (reason: string) => {
                setEligibilityGate(null);
                resolve(attempt({ reason }));
              },
            });
          });
        }
        fail(err);
        return undefined;
      }
    };
    return attempt(undefined);
  }

  /** W3 T10 — an add (one entrant or a CSV batch): any earlier late-entry notice goes first, and the answer's own
   *  `late_entry` results become the new one. Every add, late or not: an ordinary add simply answers none. */
  async function addEntrants<T>(fn: (override?: { reason: string }) => Promise<T>): Promise<T | undefined> {
    setCsvDuplicates([]);
    setLateNotice([]);
    setDepartureNotice([]);
    setRoundAdded(null);
    setSwissFinished(null);
    const res = await runGated(fn);
    if (res === undefined) return res;
    const { results, names } = lateEntryResultsOf(res);
    if (results.length === 0) return res;
    const openRounds = new Set(swissLateEntry?.openOnlineRounds ?? []);
    const known = Object.fromEntries(entrants.map((e) => [e.id, e.display_name]));
    try {
      setLateNotice(
        lateEntryNotice(results, { ...known, ...names }, {
          locale,
          onlineRoundOpen: (stageId, round) => openRounds.has(`${stageId}:${round}`),
          pooled: pooledLateEntry,
        }),
      );
    } catch (err) {
      // The notice's own refusals (an (a) without its changed entrants, a (b) without its bye holder): the add landed,
      // but what it did cannot be said truthfully — say that, rather than a notice nobody checked.
      fail(err);
    }
    return res;
  }

  /** The division's entrants by id — what the late-entry and departure notices name. */
  const namesById = Object.fromEntries(entrants.map((e) => [e.id, e.display_name]));

  /** W4 T19 (K13): a Reinstate's reply, said. Of `late_entry` only a KNOCKOUT answer (`late_entry.format`) is read here; any other
   *  reply (an ordinary reinstate, a Swiss one) says nothing, as it always did - except a league or group Reinstate's
   *  `reinstate.not_restored` (final fix wave m3). A notice that cannot be said truthfully is an error. */
  function sayReinstated(entrantId: string, reply: unknown) {
    try {
      setDepartureNotice(reinstateReplyNotice(reply, entrantId, namesById, { locale }));
    } catch (err) {
      fail(err);
    }
  }

  /** One row's `PATCH /entrants/{id}`: the row's own edits and its Reinstate. */
  async function patchRow(entrantId: string, patch: Record<string, unknown>): Promise<unknown> {
    setDepartureNotice([]);
    const res = await runGated((override) =>
      apiV1(`/api/v1/entrants/${entrantId}`, {
        method: "PATCH",
        json: withOverride(patch, override),
      }),
    );
    // W4 T19 (K13): a REINSTATE into a started knockout answers how the player rejoins it — waiting for the
    // organiser's Add to bracket, or back on the list with their place played on. Said, never a silent flip.
    if (res !== undefined && patch.status === "registered") sayReinstated(entrantId, res);
    return res;
  }

  const eligibilityBadgeList = eligibilityBadges(eligibility, msg);
  // G5 #62: the field a seed is a place in - who is still competing, not the withdrawn rows the table keeps.
  const fieldSize = entrants.filter(inTheField).length;
  // G5 #60: the count line above the list; #216: where each entrant stands among those of its own name (the whole list, not the club
  // filter's view, so a number does not change when a filter is picked).
  const count = entrantCountLine(entrants, capFigures);
  const ordinals = duplicateOrdinals(entrants);
  const showAdd = canEdit && !rosterLocked;

  return (
    <div className="space-y-6">
      {canEdit && capNotice}
      {eligibilityBadgeList.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <span className="font-medium">{msg("divset.entrants.eligibility.label")}</span>
          {eligibilityBadgeList.map((badge, i) => (
            <span key={i} className="rounded-full bg-white/70 px-2 py-0.5">
              {badge}
            </span>
          ))}
          <span className="text-amber-600">{msg("divset.entrants.eligibility.hint")}</span>
        </div>
      )}

      {canEdit && rosterLocked && (
        <p className="panel p-4 text-sm text-slate-600" data-testid="entrants-roster-locked">
          {msg("entrants.locked.note")}
        </p>
      )}

      {paywallFeature && <UpgradeGate feature={paywallFeature} viewerPlan={viewerPlan} />}
      {error && (
        <p
          ref={showError}
          data-testid="entrants-error"
          className="scroll-mt-[calc(var(--app-header-h)+1rem)] rounded-md bg-red-50 px-3 py-2 text-sm text-red-600"
        >
          {error}
        </p>
      )}
      {/* Online Chess credits (spec 2026-11-23 §7.6): the size sentence names the way out, a bigger size, and this is the way to it. */}
      {error && sizeFull && changeSizeHref !== null && (
        <Link href={changeSizeHref} data-testid="entrants-change-size" className="btn btn-ghost min-h-11 w-fit px-3 py-1.5 text-sm">
          {msg("onlineChess.sizeFull.change")}
        </Link>
      )}
      {/* W3 T12 Phase 2 — "Add a round", the recovery SWISS_NO_ROUND_LEFT's own sentence names, offered only while the
          server says it goes through. After it lands the organiser adds the player again (the refused add wrote
          nothing), and the line says so. */}
      {error && addRoundFor && (
        <button
          type="button"
          data-testid="entrants-add-round"
          disabled={busy}
          onClick={() =>
            void run(() =>
              apiV1<{ rounds: number }>(`/api/v1/stages/${addRoundFor}/swiss/add-round`, { method: "POST", json: {} }),
            ).then((out) => {
              if (!out) return;
              setAddRoundFor(null);
              setRoundAdded(out.rounds);
            })
          }
          className="btn btn-ghost min-h-11 px-3 py-1.5 text-sm"
        >
          {msg("stage.more.addRound")}
        </button>
      )}
      {error && finishFor && (
        <button
          type="button"
          data-testid="entrants-finish-swiss"
          disabled={busy}
          onClick={async () => {
            const offer = finishFor;
            if (!(await confirmDialog(swissFinishConfirm(offer.plan, msg)))) return;
            const out = await run(() =>
              apiV1<SwissFinishAnswer>(`/api/v1/stages/${offer.stageId}/swiss/finish`, { method: "POST", json: {} }).catch(
                (err: unknown) => {
                  // Fix round 1 (review I2): the R3 backstop's STAGE_NOT_READY is English on the wire — said here instead.
                  const text = err instanceof ApiV1Error ? swissFinishNotReadyText(err.code, msg) : null;
                  throw text === null ? err : new Error(text);
                },
              ),
            );
            if (!out) return;
            setFinishFor(null);
            setAddRoundFor(null);
            setSwissFinished(swissFinishedNotice(out, msg, msgPlural));
          }}
          className="btn btn-ghost min-h-11 px-3 py-1.5 text-sm"
        >
          {msg("stage.more.finishSwiss")}
        </button>
      )}
      {swissFinished !== null && (
        <p role="status" data-testid="entrants-swiss-finished" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          {swissFinished}
        </p>
      )}
      {roundAdded !== null && (
        <p role="status" data-testid="entrants-round-added" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          {msg("entrants.lateEntry.roundAdded", { round: roundAdded })}
        </p>
      )}
      {namesOfferable &&
        toolNames.length > 0 &&
        (entrantModel.kinds.includes("individual") || entrantModel.kinds.includes("team")) && (
          <div
            data-testid="entrants-tool-handoff"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-purple-200 bg-purple-50 px-4 py-3 text-sm text-purple-950"
          >
            <div className="min-w-0">
              <p className="font-medium">{msg("entrants.toolHandoff.prompt", { count: toolNames.length })}</p>
              <p data-testid="entrants-tool-handoff-names" className="mt-1 text-xs [overflow-wrap:anywhere]">
                {toolNames.slice(0, 5).join(", ")}
                {toolNames.length > 5 ? ` ${msg("entrants.toolHandoff.more", { count: toolNames.length - 5 })}` : null}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!(entrantModel.defaultKind === "team" || !entrantModel.kinds.includes("individual")) && personsLoad === "failed" ? (
                <button
                  type="button"
                  data-testid="entrants-tool-handoff-retry"
                  disabled={busy}
                  onClick={retryPersons}
                  className="btn btn-ghost min-h-11 px-3 py-1.5 text-sm font-medium"
                >
                  {msg("entrants.add.newPlayer.retry")}
                </button>
              ) : null}
              <button
                type="button"
                data-testid="entrants-tool-handoff-apply"
                disabled={busy || (!(entrantModel.defaultKind === "team" || !entrantModel.kinds.includes("individual")) && personsLoad !== "ready")}
                onClick={async () => {
                  const teamMode = entrantModel.defaultKind === "team" || !entrantModel.kinds.includes("individual");
                  if (teamMode) {
                    const body = toolNames.map((display_name, idx) => ({
                      kind: "team" as const,
                      display_name,
                      seed: idx + 1,
                      allow_duplicate: true,
                    }));
                    const added = await addEntrants((override) =>
                      apiV1<{ display_name: string }>(`/api/v1/divisions/${divisionId}/entrants`, {
                        method: "POST",
                        json: body.map((e) => withOverride(e, override)),
                      }),
                    );
                    if (added !== undefined) forgetToolNames();
                    return;
                  }
                  if (personsLoad !== "ready") return;
                  const rows: CsvRow[] = toolNames.map((name, idx) => ({ name, seed: idx + 1 }));
                  const plan = planCsvImport(rows, entrants.filter(inTheField), persons);
                  if (plan.entrants.length === 0) {
                    forgetToolNames();
                    return;
                  }
                  const added = await addEntrants((override) =>
                    apiV1<{ display_name: string }>(`/api/v1/divisions/${divisionId}/entrants`, {
                      method: "POST",
                      json: plan.entrants.map((e) => withOverride({ ...e, allow_duplicate: true }, override)),
                    }),
                  );
                  if (added !== undefined) {
                    forgetToolNames();
                    retryPersons();
                  }
                }}
                className="btn btn-primary min-h-11 px-3 py-1.5 text-sm"
              >
                {msg("entrants.toolHandoff.apply", { count: toolNames.length })}
              </button>
              <button
                type="button"
                data-testid="entrants-tool-handoff-dismiss"
                disabled={busy}
                onClick={forgetToolNames}
                className="btn btn-ghost min-h-11 px-3 py-1.5 text-sm"
              >
                {msg("entrants.toolHandoff.dismiss")}
              </button>
            </div>
          </div>
        )}
      {canEdit && (
        <div role="status" data-testid="entrants-departure-notice" className="space-y-1.5 empty:hidden">
          {departureNotice.map((line, i) => (
            <p
              key={i}
              data-testid="entrants-departure-line"
              data-tone={line.tone}
              className={`rounded-md px-3 py-2 text-sm ${
                line.tone === "todo" ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-700"
              }`}
            >
              {lateEntryNoticeText(line, { t: msg, plural: msgPlural })}
            </p>
          ))}
        </div>
      )}

      {/* G5 #171: the LIST first. Below `lg` this is one column and the page order is the layout - the count and who is already in, then
          the Add card - so a duplicate can be seen before it is added; from `lg` the Add card sits beside the list. The banner row above
          is shared by both columns, so a refusal from either is not lost under a tall form. */}
      <div className={showAdd ? "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start" : "space-y-6"}>
        <div data-testid="entrants-list" className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
          {/* G5 #60: "5 entrants · room for 27 more". The room is the door's own figure (`capFigures`, read once by the page for the limit
              strip), so a division with no cap says how many are in and nothing more. The jump is for the single-column order, where the
              Add card is below the list; from `lg` the card is beside it. */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p data-testid="entrants-count" className="min-w-0 text-sm font-medium text-slate-700">
              {count.room === null
                ? msgPlural("entrants.count.line", count.live)
                : `${msgPlural("entrants.count.line", count.live)} · ${msgPlural("entrants.count.room", count.room)}`}
            </p>
            {showAdd && (
              <a
                href="#add-entrant"
                data-testid="entrants-jump-add"
                className="inline-flex min-h-11 items-center text-sm font-semibold text-purple-700 underline lg:hidden"
              >
                {msg("entrants.add.title")}
                <span aria-hidden="true" className="ml-1">↓</span>
              </a>
            )}
          </div>
          {clubs.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <span>Club</span>
              <select
                className="input max-w-xs"
                value={clubFilter}
                onChange={(e) => {
                  setClubFilter(e.target.value);
                  if (!e.target.value) setClubEntrantIds(null);
                }}
                aria-label="Filter entrants by club"
                data-testid="entrants-club-filter"
              >
                <option value="">All clubs</option>
                {clubs.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
          )}

          {longList && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1" data-testid="entrants-search-bar">
              <div className="relative min-w-0 basis-full sm:flex-1 sm:basis-auto sm:max-w-sm">
                <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  ref={entrantSearchRef}
                  type="search"
                  data-testid="entrants-search"
                  autoComplete="off"
                  aria-label={msg(ENTRANT_SEARCH_LABEL[entrantNoun])}
                  placeholder={msg(ENTRANT_SEARCH_LABEL[entrantNoun])}
                  value={entrantQuery}
                  onChange={(e) => {
                    setEntrantQuery(e.target.value);
                    setEntrantLimit(LIST_PAGE_SIZE);
                  }}
                  className="input min-h-11 w-full pl-9 pr-11 text-base md:text-sm [&::-webkit-search-cancel-button]:appearance-none"
                />
                {entrantQuery !== "" && (
                  <button
                    type="button"
                    data-testid="entrants-search-clear"
                    onClick={clearEntrantSearch}
                    aria-label={msg("entrants.search.clear")}
                    className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-slate-500 hover:text-slate-800"
                  >
                    <X aria-hidden className="h-4 w-4" />
                  </button>
                )}
              </div>
              <p role="status" data-testid="entrants-search-count" className="min-w-0 text-sm text-slate-600">
                {searchingEntrants
                  ? msg("entrants.search.matches", { total: entrantPage.total })
                  : entrantsLeft > 0
                    ? msgPlural("entrants.search.showingLeft", entrantsLeft, { shown: shownEntrants.length, total: entrantPage.total })
                    : msg("entrants.search.showing", { shown: shownEntrants.length, total: entrantPage.total })}
              </p>
            </div>
          )}

          <section className="card scroll-x scroll-x-fade">
            <table className="table">
              <thead>
                <tr>
                  <th className="px-4 py-2 text-left">{msg("entrants.table.entrant")}</th>
                  <th className="px-4 py-2 text-left">{msg("entrants.table.kind")}</th>
                  <th className="px-4 py-2 text-left">{msg("entrants.table.seed")}</th>
                  {/* The column is translated; the VALUES under it are still the
                      raw `entrants.status` enum, in English, for every locale.
                      Deliberate and owner-scoped-out (2026-09-22): mapping the enum
                      is a separate job from swapping a string. */}
                  <th className="px-4 py-2 text-left">{msg("entrants.table.status")}</th>
                  {canEdit && <th className="px-4 py-2 text-right">{msg("entrants.table.actions")}</th>}
                </tr>
              </thead>
              <tbody>
                {visibleEntrants.length === 0 && (
                  <tr>
                    <td
                      colSpan={canEdit ? 5 : 4}
                      className="px-4 py-6 text-center text-sm text-slate-400"
                      data-testid="entrants-table-empty"
                    >
                      {clubFilter ? msg("entrants.table.emptyForClub") : msg("entrants.table.empty")}
                    </td>
                  </tr>
                )}
                {longList && visibleEntrants.length > 0 && entrantPage.total === 0 && (
                  <tr>
                    <td colSpan={canEdit ? 5 : 4} className="px-4 py-6 text-center text-sm text-slate-500" data-testid="entrants-search-none">
                      <div className="sticky left-0 w-[calc(100vw-4rem)] max-w-full">
                        <span className="block min-w-0 break-words">{msg(ENTRANT_SEARCH_NONE[entrantNoun], { query: entrantQuery.trim() })}</span>
                        <button type="button" onClick={clearEntrantSearch} className="mt-2 inline-flex min-h-11 items-center px-3 font-semibold text-purple-700 underline">
                          {msg("entrants.search.clearAll")}
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
                {shownEntrants.map((e) => (
                  <EntrantTableRow
                    key={e.id}
                    entrant={e}
                    logoUrl={logoUrls?.[e.id] ?? null}
                    canEdit={canEdit}
                    busy={busy}
                    persons={persons}
                    positionGroups={positionGroups}
                    roles={roles}
                    entrantModel={entrantModel}
                    eligibility={eligibility}
                    suspensions={suspensions[e.id]}
                    otherTeamsFor={otherTeamsFor}
                    fieldSize={fieldSize}
                    ordinal={ordinals.get(e.id) ?? null}
                    deletable={divisionStatus === "setup"}
                    removable={removableIds?.includes(e.id) === true}
                    onRename={(display_name, allowDuplicate) => saveName(e.id, display_name, allowDuplicate)}
                    onPatch={(patch) => patchRow(e.id, patch)}
                    onReinstate={async () => {
                      // P2 #256: a Reinstate moves matches and results back, so it says what it does before it fires.
                      const ok = await confirmDialog({
                        title: msg("confirm.reinstateEntrant.title", { name: e.display_name }),
                        body: msg("confirm.reinstateEntrant.body"),
                        confirmLabel: msg("confirm.reinstateEntrant.label"),
                      });
                      if (ok) await patchRow(e.id, { status: "registered" });
                    }}
                    onWithdraw={async () => {
                      // Withdrawal mid-tournament does fixture surgery (spec 05
                      // §5) — spell out what it does to THIS entrant before firing (#254): one sentence from the cascade's own decision
                      // (`WithdrawalEffect`), read while the dialog is already open, never in the way of the button. An americano or mexicano
                      // seats people, which the preview does not cover: the general words stand there.
                      const ok = await confirmDialog({
                        title: msg("confirm.withdrawEntrant.title", { name: e.display_name }),
                        body: rotatesPlayers ? (
                          msg("confirm.withdrawEntrant.body")
                        ) : (
                          <WithdrawalEffect
                            read={() => apiV1<unknown>(`/api/v1/entrants/${e.id}/withdrawal-preview?as=withdrawn`)}
                            t={msg as (k: string, v?: Record<string, string | number>) => string}
                            plural={msgPlural}
                            removable={removableIds?.includes(e.id) === true}
                          />
                        ),
                        confirmLabel: msg("confirm.withdrawEntrant.label"),
                        tone: "danger",
                      });
                      if (!ok) return;
                      setDepartureNotice([]);
                      const report = await run(() =>
                        apiV1(`/api/v1/entrants/${e.id}/withdraw`, { method: "POST", json: {} }),
                      );
                      // W4 T13 review #4: a qualifier's seat taken by a lucky loser is named, not left for the organiser to find.
                      if (report !== undefined) setDepartureNotice(luckyLoserNotice(report as { lucky_loser?: never }, e.display_name, namesById));
                    }}
                    onDisqualify={async () => {
                      // Ruling 258 (RB3-17 / X-SW-23): a disqualification cascades like a withdrawal, but it is a
                      // DIFFERENT door - `PATCH /entrants/{id}` with `status: "disqualified"` (`patchEntrant`), not
                      // `POST .../withdraw`. Ruling 259: no reason or notes field. Before Start the server does the bare
                      // status flip, so there is no started-ness branch here.
                      // W5 T8b (X-WDT-10, ruling 289): the confirmation names THIS entrant's consequence before the write — her
                      // remaining matches, her played count under the 50 percent rule, and the undo — read from the cascade's own
                      // decision (`GET .../withdrawal-preview`). Ruling 260's general body stands in only when it cannot be read.
                      let consequence: ConsequenceState;
                      try {
                        const preview = await apiV1<WithdrawalPreview>(`/api/v1/entrants/${e.id}/withdrawal-preview?as=disqualified`);
                        consequence = { kind: "ready", preview };
                      } catch {
                        consequence = { kind: "failed" };
                      }
                      const ok = await confirmDialog({
                        title: msg("confirm.disqualifyEntrant.title", { name: entrantLabel(msg, e.display_name, ordinals.get(e.id)) }),
                        body: disqualifyConfirmBody(consequence, msg as (k: string, v?: Record<string, string | number>) => string, locale),
                        confirmLabel: msg("confirm.disqualifyEntrant.label"),
                        tone: "danger",
                      });
                      if (!ok) return;
                      setDepartureNotice([]);
                      const patched = await run(() =>
                        apiV1(`/api/v1/entrants/${e.id}`, { method: "PATCH", json: { status: "disqualified" } }),
                      );
                      // The disqualification's cascade runs the withdrawal's own lucky-loser step (T13): the same line.
                      if (patched !== undefined) {
                        setDepartureNotice(luckyLoserNotice((patched as { cascade?: { lucky_loser?: never } }).cascade, e.display_name, namesById));
                      }
                    }}
                    onBadge={(file) => void run(() => badgeRequest(e.id, file))}
                    onDelete={async () => {
                      // Only offered pre-setup (deletable prop) — nothing downstream
                      // to unwind yet, so no fixture-surgery warning like Withdraw's.
                      const ok = await confirmDialog({
                        title: msg("confirm.deleteEntrant.title", { name: entrantLabel(msg, e.display_name, ordinals.get(e.id)) }),
                        body: msg("confirm.deleteEntrant.body"),
                        confirmLabel: msg("confirm.deleteEntrant.label"),
                        tone: "danger",
                      });
                      if (!ok) return;
                      await run(() => apiV1(`/api/v1/entrants/${e.id}`, { method: "DELETE" }));
                    }}
                    onRemove={async () => {
                      // G5 #59: a started division's delete, offered only to an entrant the server says no match holds. The confirm says what goes
                      // with them; a refusal (ENTRANT_HAS_PLAYED, a race with a first score) comes back through `fail`, said in the organiser's language.
                      const ok = await confirmDialog({
                        title: msg("confirm.removeEntrant.title", { name: entrantLabel(msg, e.display_name, ordinals.get(e.id)) }),
                        body: msg("confirm.removeEntrant.body"),
                        confirmLabel: msg("confirm.removeEntrant.label"),
                        tone: "danger",
                      });
                      if (!ok) return;
                      await run(() => apiV1(`/api/v1/entrants/${e.id}`, { method: "DELETE" }));
                    }}
                    onSyncSquad={
                      e.team_id
                        ? async () => {
                            // Replaces the whole entry roster — spell that out.
                            const ok = await confirmDialog({
                              title: msg("confirm.syncSquad.title", { name: e.display_name }),
                              body: msg("confirm.syncSquad.body"),
                              confirmLabel: msg("confirm.syncSquad.label"),
                            });
                            if (!ok) return undefined;
                            return runGated((override) =>
                              apiV1<{ members: Member[] }>(
                                `/api/v1/entrants/${e.id}/roster/sync`,
                                { method: "POST", json: withOverride({}, override) },
                              ),
                            );
                          }
                        : undefined
                    }
                  />
                ))}
              </tbody>
            </table>
          </section>
          {longList && (
          <div ref={entrantFooterRef} tabIndex={-1} className="outline-none" data-testid="entrants-list-footer">
            {entrantPage.total > shownEntrants.length && (
              <button
                type="button"
                data-testid="entrants-show-more"
                onClick={() => {
                  // The press that reveals the last rows removes the button: focus goes to the (always mounted) footer, not to the page.
                  if (nextPageSize(entrantPage.total, shownEntrants.length) >= entrantPage.total - shownEntrants.length) entrantFooterRef.current?.focus();
                  setEntrantLimit((l) => l + LIST_PAGE_SIZE);
                }}
                className="btn btn-ghost min-h-11 w-full justify-center text-sm sm:w-auto"
              >
                {msg("entrants.search.more", { count: nextPageSize(entrantPage.total, shownEntrants.length) })}
              </button>
            )}
          </div>
          )}
        </div>
        {showAdd && (
          // W3 T10 — `#add-entrant` is where the Swiss stage rail's "Add late player" lands (the form itself, reused).
          <section
            id="add-entrant"
            // From `lg` the Add card is the right-hand column; where the screen is tall enough for the whole card it stays in view while the
            // list scrolls (a card taller than the screen would hide its lower half, so below that height it just scrolls with the page).
            className="min-w-0 scroll-mt-20 space-y-3 lg:col-start-2 lg:row-start-1 lg:top-20 lg:[@media(min-height:56rem)]:sticky"
          >
            {swissLateEntry && (
              <p
                data-testid="entrants-swiss-late-note"
                className="rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-sm text-purple-800"
              >
                {msg("entrants.swissLate.note")}
              </p>
            )}
            {knockoutLateEntry && (
              <p
                data-testid="entrants-knockout-late-note"
                className="rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-sm text-purple-800"
              >
                {msg(knockoutLateNoteKey(knockoutLateKind))}
              </p>
            )}
            {tableLateEntry && (
              <p
                data-testid="entrants-table-late-note"
                className="rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-sm text-purple-800"
              >
                {msg(tableLateEntry.kind === "group" ? "entrants.tableLate.noteGroup" : "entrants.tableLate.noteLeague")}
              </p>
            )}
            <AddEntrantForm
              persons={persons}
              personsReady={personsLoad === "ready"}
              personsFailed={personsLoad === "failed"}
              onRetryPersons={retryPersons}
              onPersonCreated={(person) =>
                setPersons((prev) => (prev.some((p) => p.id === person.id) ? prev : [...prev, person]))
              }
              fieldSize={fieldSize}
              teams={teams}
              enteredTeamIds={enteredTeamIds}
              heldBy={heldBy}
              entrantModel={entrantModel}
              busy={busy}
              americanoLateJoin={americanoLateJoin}
              rotatesPlayers={rotatesPlayers}
              poolField={
                pooledLateEntry ? (
                  <div data-testid="entrants-late-pool-field" className="space-y-1">
                    <TableLatePoolSelect
                      id="entrants-late-pool"
                      testId="entrants-late-pool"
                      pools={latePools}
                      value={latePoolValue}
                      onChange={setLatePool}
                      disabled={busy}
                    />
                    <p className="text-xs text-slate-500">{msg("entrants.tableLate.poolHint")}</p>
                  </div>
                ) : null
              }
              onSubmit={(payload) =>
                addEntrants((override) =>
                  apiV1<{ roster_keys_dropped?: number }>(
                    `/api/v1/divisions/${divisionId}/entrants`,
                    {
                      method: "POST",
                      // W5 T23 (X-CU-11): the Group field rides the one add as `late_entry_pool` (the server refuses a letter that is no
                      // pool of the stage by name). A CSV batch sends none: each of its rows joins the smallest pool at that moment.
                      // Fix round 1 m1: only a pool the organiser PICKED is named; left at the default the server's own `choosePool`
                      // decides at the add (the field's read may be stale by then — another late player may have joined).
                      json: withOverride(pooledLateEntry && latePool !== null && latePoolValue === latePool ? { ...payload, late_entry_pool: latePool } : payload, override),
                    },
                  ).catch(asDuplicateName),
                )
              }
              importControls={
                <CsvImport
                  busy={busy}
                  personsReady={personsLoad === "ready"}
                  personsFailed={personsLoad === "failed"}
                  onRetryPersons={retryPersons}
                  onImport={async (rows) => {
                    // G5 #328 #329: the file is PLANNED before anything is written. It used to create each unknown player with its
                    // own POST before the entrants request, so any refusal left those players behind and a second import of the
                    // same file met "already on another team" for the whole batch. Now `planCsvImport` leaves out the names the
                    // division already holds (or the file repeats), a name Players holds is that person and every other name rides
                    // INLINE as `new_person`: the server creates the players in the entrants' own transaction, so a refusal writes
                    // nothing, and the eligibility-override retry below re-sends the same body with nothing minted twice.
                    //
                    // RS011 review fix 5: this bulk path goes through `runGated` (via `addEntrants`) like the other roster writes, so
                    // an ELIGIBILITY_VIOLATION opens the override dialog. `withOverride` is applied to EVERY entrant of the batch on a
                    // confirmed retry: the 422 names only the FIRST offender (createEntrants throws inside its per-input loop), so
                    // "the organiser just confirmed this batch is fine" is the only safe reading.
                    //
                    // A directory that has not loaded would make every name look new, so the button is off until it has and this
                    // refuses the same way (a guard, not a comment).
                    if (personsLoad !== "ready") return;
                    setCsvNote(null);
                    const plan = planCsvImport(rows, entrants.filter(inTheField), persons);
                    // A file that needs a kind this division does not take is stopped here, in the organiser's words, rather than
                    // meeting the server's English after the fact. Nothing has been written yet.
                    if (!entrantModel.kinds.includes(plan.kind)) {
                      setCsvDuplicates([]);
                      setPaywallFeature(null);
                      const word = (k: EntrantKind) => msg(ENTRANT_KIND_LABEL[k]).toLocaleLowerCase(locale);
                      // Through `fail`, so a recovery button an earlier, different refusal left (Add a round, a bigger size) goes.
                      fail(
                        new Error(
                          msg("entrants.import.noKind", {
                            wanted: word(plan.kind),
                            allowed: new Intl.ListFormat(locale, { style: "long", type: "disjunction" }).format(entrantModel.kinds.map(word)),
                          }),
                        ),
                      );
                      return;
                    }
                    // Nothing left to add (every name is already in): no request - the schema refuses an empty batch anyway.
                    if (plan.entrants.length === 0) {
                      setError(null);
                      setCsvDuplicates([]);
                      setCsvNote({ added: 0, skipped: plan.skipped });
                      return;
                    }

                    // BUG 6: a CSV batch is never refused for a repeated name - it says which names repeat, after.
                    const added = await addEntrants((override) =>
                      apiV1<{ display_name: string; duplicate_name?: boolean }[]>(`/api/v1/divisions/${divisionId}/entrants`, {
                        method: "POST",
                        json: plan.entrants.map((e) => withOverride({ ...e, allow_duplicate: true }, override)),
                      }),
                    );
                    setCsvDuplicates((added ?? []).filter((r) => r.duplicate_name).map((r) => r.display_name));
                    if (added === undefined) return;
                    setCsvNote({ added: added.length, skipped: plan.skipped });
                    // The inline players now exist: re-read Players so the picker, and the next file, know them.
                    retryPersons();
                  }}
                />
              }
            />
            {csvDuplicates.length > 0 && (
              <p role="status" data-testid="entrants-duplicate-note" className="min-w-0 break-words rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {msg("entrants.duplicate.csvNote", { names: csvDuplicates.join(", ") })}
              </p>
            )}
            {/* G5 #328: what the last import did, and which names it left out - an always-mounted live region, so it is announced. */}
            <div role="status" data-testid="entrants-import-note" className="min-w-0 space-y-1.5 empty:hidden">
              {csvNote !== null && csvNote.added > 0 && (
                <p data-testid="entrants-import-done" className="min-w-0 break-words rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
                  {msgPlural("entrants.import.done", csvNote.added)}
                </p>
              )}
              {csvNote !== null && csvNote.skipped.length > 0 && (
                <p data-testid="entrants-import-skipped" className="min-w-0 break-words rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  {msgPlural("entrants.import.alreadyIn", csvNote.skipped.length, { names: csvNote.skipped.join(", ") })}
                </p>
              )}
            </div>
            {/* W3 T10 — what the last add did to the running Swiss. A live region that is always mounted, so the lines
                are announced when they arrive; emerald for what is done, amber for what the organiser still owes. */}
            <div role="status" data-testid="entrants-late-entry-notice" className="space-y-1.5 empty:hidden">
              {lateNotice.map((line, i) => (
                <p
                  key={i}
                  data-testid="entrants-late-entry-line"
                  data-tone={line.tone}
                  className={`min-w-0 break-words rounded-md px-3 py-2 text-sm ${
                    line.tone === "todo" ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-700"
                  }`}
                >
                  {lateEntryNoticeText(line, { t: msg, plural: msgPlural })}
                </p>
              ))}
            </div>
          </section>
        )}
      </div>

      <EligibilityOverrideDialog
        open={eligibilityGate !== null}
        violations={eligibilityGate?.violations ?? []}
        busy={busy}
        onCancel={() => eligibilityGate?.onCancel()}
        onConfirm={(reason) => eligibilityGate?.onConfirm(reason)}
        testId="eligibility-override"
      />
    </div>
  );
}

/** RS007/V380 — category/age-band badges plus the raw organiser note, in
 *  that order. `open`/null carries no restriction to announce (same
 *  precedent as the registration hub row's own categoryLabel — "Null/open
 *  ... never a badge; only an explicit mens/womens/mixed restriction is
 *  worth one"); the note renders VERBATIM (organiser-authored free text,
 *  not a translated label — same "render as TEXT, never HTML/markdown"
 *  rule the public register/join pages follow for the identical column). */
export function eligibilityBadges(
  e: EntrantsPanelEligibility,
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string[] {
  const badges: string[] = [];
  // e.category is the raw `divisions.category` column (string | null,
  // matching DivisionRow — divisions.ts); the DB CHECK/zod enum already
  // constrain its real values to DivisionCategoryValue, same precedent as
  // this file's own `kind as EntrantKind` narrowing elsewhere.
  const category = resolveDivisionCategory(e.category as DivisionCategoryValue | null);
  if (category !== "open") badges.push(msg(ENTRANT_CATEGORY_KEY[category]));
  const ageBand = deriveAgeBand(e.age_min, e.age_max);
  if (ageBand.kind === "range") {
    badges.push(msg("reg.hub.row.ageBand.range", { min: ageBand.min, max: ageBand.max }));
  } else if (ageBand.kind === "min") {
    badges.push(msg("reg.hub.row.ageBand.min", { min: ageBand.min }));
  } else if (ageBand.kind === "max") {
    badges.push(msg("reg.hub.row.ageBand.max", { max: ageBand.max }));
  }
  if (e.eligibility_note) badges.push(e.eligibility_note);
  return badges;
}

// ---------------------------------------------------------------------------
// Add one entrant
// ---------------------------------------------------------------------------

const STORAGE_BASE = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""}/storage/v1/object/public/assets`;

function AddEntrantForm({
  persons,
  personsReady,
  personsFailed,
  onRetryPersons,
  onPersonCreated,
  fieldSize,
  teams,
  enteredTeamIds,
  heldBy,
  entrantModel,
  busy,
  onSubmit,
  importControls,
  poolField,
  americanoLateJoin = null,
  rotatesPlayers = false,
}: {
  persons: Person[];
  /** Players has finished loading, so New player's duplicate check sees the whole directory. */
  personsReady?: boolean;
  /** Players failed to load: New player says so and offers Retry. */
  personsFailed?: boolean;
  onRetryPersons?: () => void;
  /** A New player was created in Players (owner ruling 2026-11-01): the panel's list learns them. */
  onPersonCreated?: (person: Person) => void;
  /** G5 #62: how many entrants are in the field now, so the Seed box can say how high a seed goes. */
  fieldSize?: number;
  teams: TeamOption[];
  enteredTeamIds: Set<string>;
  /** The entrants of this division already holding a person (UI5 item 3: one team per division). */
  heldBy?: (personId: string) => DivisionRosterRow[];
  entrantModel: EffectiveEntrantModel;
  busy: boolean;
  onSubmit: (
    payload: Record<string, unknown>,
  ) => Promise<{ roster_keys_dropped?: number } | DuplicateName | undefined>;
  /** Inline CSV-import controls rendered in the footer row. */
  importControls?: React.ReactNode;
  /** W5 T23 (X-CU-11): the late add's Group field, under the form's title, above whichever mode's fields. */
  poolField?: React.ReactNode;
  /** W7a app PR B Task 10: the drawn americano's redraw plan, said above the add (`americanoLateJoinNotice`). */
  americanoLateJoin?: AmericanoLateJoin | null;
  rotatesPlayers?: boolean;
}) {
  // "Existing team" mode enrolls a whole team, so it only makes sense when this
  // division actually accepts a team kind AND the org has teams (created by
  // import). Otherwise the form is exactly the old "new entrant" flow.
  const teamKindAllowed = entrantModel.kinds.includes("team");
  const canExisting = teamKindAllowed && teams.length > 0;
  // Teams load after first paint; default to "existing" once available, but
  // never override a mode the organiser explicitly picked. Derived — the
  // default follows `canExisting` in the same render, never one effect late.
  const [picked, setPicked] = useState<"existing" | "new" | null>(null);
  const mode = picked ?? (canExisting ? "existing" : "new");
  const msg = useMsg();

  return (
    <form className="card space-y-3 p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-700">{msg("entrants.add.title")}</h3>
        {canExisting && (
          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 text-xs">
            {(["existing", "new"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => {
                  setPicked(m);
                }}
                className={`rounded-md px-2.5 py-1 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 ${
                  mode === m ? "bg-purple-600 text-white" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {msg(m === "existing" ? "entrants.add.mode.existing" : "entrants.add.mode.new")}
              </button>
            ))}
          </div>
        )}
      </div>

      {poolField}
      {mode === "existing" && canExisting ? (
        <ExistingTeamFields
          teams={teams}
          enteredTeamIds={enteredTeamIds}
          busy={busy}
          onSubmit={onSubmit}
        />
      ) : (
        <NewEntrantFields
          persons={persons}
          personsReady={personsReady}
          personsFailed={personsFailed}
          onRetryPersons={onRetryPersons}
          onPersonCreated={onPersonCreated}
          fieldSize={fieldSize}
          heldBy={heldBy}
          entrantModel={entrantModel}
          busy={busy}
          onSubmit={onSubmit}
          americanoLateJoin={americanoLateJoin}
          rotatesPlayers={rotatesPlayers}
        />
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">{importControls}</div>
    </form>
  );
}

/** Mode A: enroll a team that already exists (season rollover, league + cup). */
/** Exported for tests only — nothing else imports it, for the same reason
 *  `EntrantTableRow` is: the squad preview below is gated on `selectedId`, a
 *  `useState` this form owns, so a static render can never pick a team and
 *  the preview's copy could only ever be declared, never witnessed. */
export function ExistingTeamFields({
  teams,
  enteredTeamIds,
  busy,
  onSubmit,
}: {
  teams: TeamOption[];
  enteredTeamIds: Set<string>;
  busy: boolean;
  onSubmit: (
    payload: Record<string, unknown>,
  ) => Promise<{ roster_keys_dropped?: number } | DuplicateName | undefined>;
}) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const [filter, setFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copyRoster, setCopyRoster] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const submitInFlight = useRef(false);
  // BUG 6: the team whose name the server says is already in the division.
  const [taken, setTaken] = useState<{ teamId: string; name: string } | null>(null);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const rows = q
      ? teams.filter(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            (t.club_name ?? "").toLowerCase().includes(q),
        )
      : teams;
    return rows.slice(0, 12);
  }, [teams, filter]);

  const selected = teams.find((t) => t.id === selectedId) ?? null;
  const canCopy = Boolean(selected?.latest_entrant_id);

  function submit() {
    return send(false);
  }

  async function send(allowDuplicate: boolean) {
    // Single flight, as New entrant's submit (BUG 7).
    if (!selected || submitInFlight.current) return;
    submitInFlight.current = true;
    setNote(null);
    try {
      const res = await onSubmit({
        kind: "team",
        team_id: selected.id,
        // display_name is intentionally omitted — the server snapshots it from
        // the team so a later rename never rewrites historical standings.
        ...(copyRoster && selected.latest_entrant_id
          ? { copy_roster_from_entrant_id: selected.latest_entrant_id }
          : {}),
        ...(allowDuplicate ? { allow_duplicate: true } : {}),
      });
      if (res === undefined) return; // failed — panel shows the error (incl. 409)
      if (isDuplicateName(res)) {
        setTaken({ teamId: selected.id, name: res.duplicateName });
        return;
      }
      setTaken(null);
      setSelectedId(null);
      setFilter("");
      setNote(
        res.roster_keys_dropped
          ? msgPlural("entrants.add.enrolledDropped", res.roster_keys_dropped)
          : msg("entrants.add.added", { name: selected.name }),
      );
    } finally {
      submitInFlight.current = false;
    }
  }

  return (
    <div className="space-y-3">
      <input
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        className="input"
        placeholder={msg("entrants.add.searchTeams")}
        aria-label={msg("entrants.add.searchTeams.label")}
      />
      <div className="flex flex-wrap gap-1.5">
        {teams.length === 0 && (
          <span className="text-xs text-slate-400">{msg("entrants.add.noTeams")}</span>
        )}
        {filtered.map((t) => {
          const entered = enteredTeamIds.has(t.id);
          const isSelected = t.id === selectedId;
          return (
            <button
              key={t.id}
              type="button"
              disabled={entered}
              onClick={() => setSelectedId(isSelected ? null : t.id)}
              data-testid="enroll-team-option"
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition ${
                entered
                  ? "cursor-not-allowed border-slate-200 text-slate-300"
                  : isSelected
                    ? "border-purple-500 bg-purple-50 text-purple-700"
                    : "border-slate-200 text-slate-600 hover:border-purple-200"
              }`}
              title={t.club_name ?? undefined}
            >
              {t.logo_path && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`${STORAGE_BASE}/${t.logo_path}`}
                  alt=""
                  className="h-4 w-4 rounded object-contain"
                />
              )}
              <span>{t.name}</span>
              {t.club_short_name && (
                <span className="text-[10px] text-slate-400">{t.club_short_name}</span>
              )}
              {entered && <span className="text-[10px] text-slate-400">· {msg("entrants.add.alreadyEntered")}</span>}
            </button>
          );
        })}
      </div>

      <label className="flex items-center gap-2 text-xs text-slate-600">
        <input
          type="checkbox"
          checked={copyRoster && canCopy}
          disabled={!canCopy}
          onChange={(e) => setCopyRoster(e.target.checked)}
        />
        {msg("entrants.add.copyRoster")}
        {!canCopy && selected && <span className="text-slate-400">{msg("entrants.add.noEarlierRoster")}</span>}
      </label>

      {/* Roster preview: enrollment seeds from the squad exactly once, so an
          empty squad silently produces an empty entry roster — say so BEFORE
          the organiser enrolls, not after they expand the row and wonder. */}
      {selected && !(copyRoster && canCopy) && (
        selected.squad_count > 0 ? (
          <p
            className="text-xs text-slate-500"
            data-testid="squad-preview"
            data-squad-empty="false"
            data-squad-count={String(selected.squad_count)}
          >
            {/* `plural()`, not `count > 1 ? "s" : ""` — the suffix trick is the
                construction that cannot survive translation at all. */}
            {msgPlural("entrants.add.squadPreview", selected.squad_count)}
          </p>
        ) : (
          <p
            className="text-xs text-amber-600"
            data-testid="squad-preview"
            data-squad-empty="true"
            data-squad-count="0"
          >
            {/* The sentence NAMES A CONTROL, so it interpolates that control's
                own key rather than gluing a translated fragment in: four
                locales put the name in four different places (Dutch ends on
                "gebruik later “…”"), and whatever the button says, this says.
                A glued fragment is the word-order trap the Swiss legend paid
                for. */}
            {msg("entrants.add.squadEmpty", { control: msg("entrants.row.syncSquad") })}
          </p>
        )
      )}

      {note && <p className="text-xs text-emerald-600">{note}</p>}

      <button
        type="button"
        onClick={submit}
        disabled={busy || !selected}
        data-testid="entrants-add-team-submit"
        className="btn btn-primary"
      >
        {busy ? msg("entrants.add.enrolling") : msg("entrants.add.enroll")}
      </button>
      {taken !== null && taken.teamId === selectedId && (
        <DuplicateNameWarning
          question={msg("entrants.duplicate.addQuestion", { name: taken.name })}
          confirmLabel={msg("entrants.duplicate.addConfirm")}
          cancelLabel={msg("entrants.duplicate.cancel")}
          busy={busy}
          onConfirm={() => send(true)}
          onCancel={() => setTaken(null)}
        />
      )}
    </div>
  );
}

/** Mode B: the original ad-hoc entrant (scratch pairs, one-offs) — never
 *  creates a team, kept deliberately as an explicit choice. The add form now
 *  follows the division's effective entrant model: it offers only the allowed
 *  kinds, and individual/pair entrants derive their display name from the
 *  picked people instead of a free-text box. Exported for the markup test. */
/** One of a pair's two seats: a player from Players (one made in the New player panel is in Players from then on). */
interface PairSeat {
  id: string;
  name: string;
}

/** Nobody held: the picker's default when no roster map is handed in. */
const NO_ONE_HELD = (): DivisionRosterRow[] => [];

type HeldMsg = (key: MessageKey, vars?: Record<string, string | number>) => string;
type Holder = { entrant_name: string; entrant_kind?: unknown };
/** An individual entrant holding the person is the person's own entry: "Yara is already on Yara" is said as "entered". */
const entersOnTheirOwn = (holder: Holder): boolean => holder.entrant_kind === "individual";

/** "On <team>" (or "Already entered") beside a person another entrant of the division already holds (UI5 item 3). A plain
 *  function, not a component: it is part of the chip's own text. */
function heldByNote(msg: HeldMsg, holder: Holder) {
  return (
    <span className="ml-1.5 font-medium text-slate-600">
      {entersOnTheirOwn(holder) ? msg("entrants.add.alreadyEntered") : msg("entrants.add.onOtherTeam", { team: holder.entrant_name })}
    </span>
  );
}

/** The one sentence for a person the division already holds: entered on their own, or on a team. */
function heldSentence(msg: HeldMsg, name: string, holder: Holder): string {
  return entersOnTheirOwn(holder)
    ? msg("entrants.err.personAlreadyEntered", { name })
    : msg("entrants.err.personOnOtherTeam", { name, team: holder.entrant_name });
}

/** 409 PERSON_ON_OTHER_TEAM in the organiser's language: one sentence per person the payload names, with the team that
 *  holds them. Null for any other refusal, or a payload that names nobody (the caller keeps the server's message). */
function personOnOtherTeamText(
  code: string | undefined,
  extra: Record<string, unknown>,
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string,
): string | null {
  if (code !== "PERSON_ON_OTHER_TEAM" || !Array.isArray(extra.conflicts)) return null;
  const lines = (extra.conflicts as { person_name?: unknown; entrant_name?: unknown; entrant_kind?: unknown }[])
    .filter((c) => typeof c.person_name === "string" && typeof c.entrant_name === "string")
    .map((c) => heldSentence(msg, c.person_name as string, { entrant_name: c.entrant_name as string, entrant_kind: c.entrant_kind }));
  return lines.length > 0 ? lines.join(" ") : null;
}

/** The test ids of the seated picker (a pair's two seats, a team's squad, an individual's one): one block, an id family per kind.
 *  The pair's are the ones e2e/support/pair-picker.ts drives; a team and an individual keep the form's "New player" ids (one control
 *  serves every kind that is not a pair), and take `entrants-add-team-*` / `entrants-add-individual-*` for the rest. */
function seatedIds(kind: EntrantKind) {
  const root = `entrants-add-${kind}`;
  const pair = kind === "pair";
  return {
    root,
    search: `${root}-search`,
    chips: `${root}-chips`,
    noMatch: `${root}-no-match`,
    held: `${root}-held`,
    selected: `${root}-selected`,
    seatBox: (n: number) => `${root}-seat-${n}`,
    remove: (n: number) => `${root}-remove-${n}`,
    newBox: pair ? `${root}-new` : "new-player",
    newOpen: pair ? `${root}-new-open` : "new-player-open",
    newNote: pair ? `${root}-new-note` : "new-player-note",
    loadFailed: pair ? `${root}-load-failed` : "new-player-load-failed",
    retry: pair ? undefined : "new-player-retry",
  };
}

export function NewEntrantFields({
  persons: directory,
  personsReady = true,
  personsFailed = false,
  onRetryPersons,
  onPersonCreated,
  fieldSize,
  heldBy = NO_ONE_HELD,
  entrantModel,
  busy,
  onSubmit,
  americanoLateJoin = null,
  rotatesPlayers = false,
}: {
  persons: Person[];
  /** UI5 item 3: the entrants of this division already holding a person. A held person is left out of the suggestions;
   *  a search shows them disabled, "On <team>"; the pick path ignores them. Default: nobody is held. */
  heldBy?: (personId: string) => DivisionRosterRow[];
  /** False while Players is still loading: New player waits, or its duplicate check would miss people. */
  personsReady?: boolean;
  /** Players failed to load: say so, offer Retry, and keep New player off. */
  personsFailed?: boolean;
  onRetryPersons?: () => void;
  onPersonCreated?: (person: Person) => void;
  /** G5 #62: the entrants in the field now. The Seed box's `max` is this plus the entrant being added; absent, no max. */
  fieldSize?: number;
  entrantModel: EffectiveEntrantModel;
  busy: boolean;
  onSubmit: (payload: Record<string, unknown>) => Promise<unknown>;
  /** W7a app PR B Task 10 (R24 pick 6 "A"): the drawn americano's redraw plan; the notice names the typed player. */
  americanoLateJoin?: AmericanoLateJoin | null;
  /** An americano or mexicano: Add stays off until a player is picked or created. */
  rotatesPlayers?: boolean;
}) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const [kind, setKind] = useState<string>(entrantModel.defaultKind);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [seed, setSeed] = useState("");
  const [memberIds, setMemberIds] = useState<string[]>([]);
  // G5 pair, team and individual forms (option B): a pair is two CHIPS from Players, a team is as many as its squad takes, an
  // individual is one (`memberIds`, up to `entrantKindCap`); a player made in the New player panel is seated like a chip. The
  // search box is the same one for all three.
  const [pairSeats, setPairSeats] = useState<PairSeat[]>([]);
  const [seatQuery, setSeatQuery] = useState("");
  // New player (owner ruling 2026-11-01): people created from this form. Kept here as well as handed up, so the pick
  // and the derived name see them in the same render the create lands in, whatever the parent does with the callback.
  const [created, setCreated] = useState<Person[]>([]);
  const persons = useMemo(
    () => [...directory, ...created.filter((c) => !directory.some((p) => p.id === c.id))],
    [directory, created],
  );
  const [panelOpen, setPanelOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newNote, setNewNote] = useState<NewPlayerNote | null>(null);
  // Single flight: a fast second tap reaches the SAME handler before `creating` re-renders it disabled.
  const createInFlight = useRef(false);
  const submitInFlight = useRef(false);
  const [addedName, setAddedName] = useState<string | null>(null);
  // BUG 6: the server's "that name is taken", with the request it answered. Asked only while the form still says the same.
  const [taken, setTaken] = useState<{ request: string; name: string } | null>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const noteLine = useRef<HTMLParagraphElement>(null);
  const panelWasOpen = useRef(false);
  // Focus returns to "+ New player" as the panel shuts (Safari never focused it on the tap, so the Modal's own restore
  // has nothing to go back to). A create that filled the last seat leaves that button off: the note takes focus then.
  useEffect(() => {
    if (panelOpen) {
      panelWasOpen.current = true;
      return;
    }
    if (!panelWasOpen.current) return;
    panelWasOpen.current = false;
    if (openButton.current && !openButton.current.disabled) openButton.current.focus();
    else noteLine.current?.focus();
  }, [panelOpen]);

  const isIndividual = kind === "individual";
  const isTeam = kind === "team";
  const isPair = kind === "pair";
  const cap = entrantKindCap(kind, entrantModel);
  const singleKind = entrantModel.kinds.length === 1;

  // G5 pair, team and individual forms (option B): the seats, as the form shows them (a pair's two, a team's squad in the order
  // picked, an individual's one). A seated player another entrant of the division now holds keeps Add off, by name (the roster can
  // change under an open form).
  const pairMembers = pairSeats.map((seat) => ({ person_id: seat.id, is_captain: false, roles: [] as string[] }));
  const seatList: PairSeat[] = isPair
    ? pairSeats
    : memberIds.flatMap((id) => {
        const found = persons.find((p) => p.id === id);
        return found ? [{ id, name: found.full_name }] : [];
      });
  const seatHeld = seatList.map((seat) => ({ seat, holder: heldBy(seat.id)[0] })).find((x) => x.holder !== undefined) ?? null;
  const pairSameName = pairSeats.length === PAIR_SEATS && pairSeats[0]!.name.toLowerCase() === pairSeats[1]!.name.toLowerCase();
  // The seats are full: a pair's two, an individual's one, a team's squad maximum (a team with none declared never fills).
  const seatsFull = isPair ? pairSeats.length >= PAIR_SEATS : memberIds.length >= cap;
  // The chips: the three players added most recently, newest first; typing searches ALL players and lists up to five matches
  // (lib/pair-chip-list.ts). Seated players leave the list (they are in a seat); a player another entrant holds is listed
  // after the free ones, greyed.
  const seatChips = useMemo(
    () => pairChipList(persons, new Set(isPair ? pairSeats.map((seat) => seat.id) : memberIds), (id) => heldBy(id).length > 0, seatQuery),
    [isPair, persons, pairSeats, memberIds, heldBy, seatQuery],
  );

  // Derived name from the people: individual → the person picked, pair →
  // "A & B" from the two seated players. Teams always name themselves manually.
  const pickedName = useMemo(() => {
    const picked = memberIds
      .map((id) => persons.find((p) => p.id === id)?.full_name)
      .filter((n): n is string => Boolean(n));
    return isIndividual ? (picked[0] ?? "") : "";
  }, [isIndividual, memberIds, persons]);
  // The shared create-time join: a later roster edit recognises (and
  // follows) only a name built by it — see lib/entrant-roster-name.ts.
  const derivedName = isPair ? rosterDerivedName(pairSeats.map((seat) => seat.name)) : pickedName;

  // The name shown in / submitted from the editable field. Teams and a
  // hand-edited individual/pair keep the typed value; untouched ones
  // auto-fill from the picked people. The field stays for individuals too:
  // organisers legitimately register name-only entrants with no person
  // record (board-game one-nighters) — the person pick is optional sugar.
  const nameValue = isTeam || nameTouched ? name : derivedName;
  const submitName = nameValue;
  // W7a app PR B Task 10 (R24 pick 6 "A"): a drawn americano says which rounds the add redraws, naming the player being added.
  // Fix round 2 (m5, ruling "Task 10 m5"): the redraw is promised only for an add the session will seat - exactly one person picked, on a
  // kind that is not a pair (`americanoFieldEntrantSql`, which `admitAmericanoLateEntrant` reads). Anything else - a name typed with no
  // person, a pair, a team - gets a one-line hint to pick a person instead (after Start the server refuses it by name,
  // AMERICANO_LATE_ENTRY_NEEDS_PERSON), and the button says the plain Add.
  const seatsOnePerson = kind !== "pair" && memberIds.length === 1;
  const lateJoinNotice =
    americanoLateJoin === null || americanoLateJoin === "mexicano" || !seatsOnePerson ? null : americanoLateJoinNotice(americanoLateJoin, submitName, msg as never);
  const lateJoinPickHint = americanoLateJoin !== null && !seatsOnePerson;
  // Owner 2026-12-08: an americano or mexicano seats people, so a typed name alone is not addable there.
  const needsPlayer = rotatesPlayers && (isPair ? pairSeats.length : memberIds.length) === 0;

  /** A kind switch carries the players seated, as many as the new kind takes, in the order picked: an individual's pick is a pair's
   *  first player, a squad's first two are a pair, a pair's two start a squad, and anything shrinks to an individual's first. Nothing
   *  is kept aside for a later switch back - what did not fit is a chip again. */
  function pickKind(next: string) {
    const carried = seatList.slice(0, entrantKindCap(next, entrantModel));
    setKind(next);
    setPairSeats(next === "pair" ? carried : []);
    setMemberIds(next === "pair" ? [] : carried.map((seat) => seat.id));
  }

  /** A tap on a chip seats the player: a pair's next free seat, the next place in a squad, an individual's one seat (`cap` is 1). A
   *  held player is never seated, nor one past the cap, nor the same one twice, whatever reached here (a stale handler, a typed name). */
  function seatPlayer(p: Person) {
    if (heldBy(p.id).length > 0) return;
    // The search did its job: left behind it would say "No player matches" right under a successful pick, and "+ New player" would
    // open prefilled with the name just seated.
    setSeatQuery("");
    if (isPair) {
      setPairSeats((prev) => (prev.length >= PAIR_SEATS || prev.some((seat) => seat.id === p.id) ? prev : [...prev, { id: p.id, name: p.full_name }]));
    } else {
      setMemberIds((prev) => (prev.length >= cap || prev.includes(p.id) ? prev : [...prev, p.id]));
    }
  }

  function unseatPlayer(id: string) {
    if (isPair) setPairSeats((prev) => prev.filter((seat) => seat.id !== id));
    else setMemberIds((prev) => prev.filter((x) => x !== id));
  }

  function openPanel() {
    setNewNote(null);
    setPanelOpen(true);
  }

  function closePanel() {
    // Mid-create the person is already on the way: shutting now would pick them into a form the organiser thinks they left.
    if (createInFlight.current) return;
    setNewNote(null);
    setPanelOpen(false);
  }

  /** The create is over: the panel shuts and the note says what happened, under the button. */
  function finishNewPlayer(note: NewPlayerNote) {
    setNewNote(note);
    setPanelOpen(false);
  }

  async function createNewPlayer(draft: PersonDraft, photo: File | null) {
    if (createInFlight.current || seatsFull || !personsReady) return;
    const fullName = cleanPersonName(draft.full_name);
    if (!fullName) {
      setNewNote({ tone: "error", text: msg("entrants.add.newPlayer.empty") });
      return;
    }
    const existing = findPersonByName(persons, fullName);
    const holder = existing ? heldBy(existing.id)[0] : undefined;
    if (existing && holder) {
      setNewNote({ tone: "error", text: heldSentence(msg, existing.full_name, holder) });
      return;
    }
    // A pair cannot seat one player twice: said in the panel, nobody is created or seated again.
    if (existing && isPair && pairSeats.some((seat) => seat.id === existing.id)) {
      setNewNote({ tone: "error", text: msg("entrants.add.pairSameName") });
      return;
    }
    if (existing) {
      seatPlayer(existing);
      finishNewPlayer({ tone: "done", text: msg("entrants.add.newPlayer.existing") });
      return;
    }
    createInFlight.current = true;
    setCreating(true);
    setNewNote(null);
    try {
      const person = await apiV1<Person>("/api/v1/persons", { method: "POST", json: { ...draft, full_name: fullName } });
      // The person exists from here, so a photo that fails is said, not retried as a second create.
      let photoFailed = false;
      if (photo) await uploadPersonPhoto(person.id, photo).catch(() => (photoFailed = true));
      setCreated((prev) => [...prev, person]);
      onPersonCreated?.(person);
      seatPlayer(person);
      finishNewPlayer({
        tone: photoFailed ? "error" : "done",
        text: msg(photoFailed ? "entrants.add.newPlayer.photoFailed" : "entrants.add.newPlayer.created", { name: person.full_name }),
      });
    } catch {
      setNewNote({ tone: "error", text: msg("entrants.add.newPlayer.failed") });
    } finally {
      createInFlight.current = false;
      setCreating(false);
    }
  }

  const request = () => ({
    kind,
    display_name: submitName,
    seed: seed ? Number(seed) : null,
    members: isPair ? pairMembers : memberIds.map((id) => ({ person_id: id, is_captain: false, roles: [] })),
  });
  const asked = taken !== null && taken.request === JSON.stringify(request()) ? taken : null;

  // ONE predicate for the Add button and the Enter key (G5 #61), so the two can never disagree: Enter adds exactly when the
  // button could be pressed. A pair or a team also waits for a player that is on another team of the division to come off, and a
  // pair for two different names.
  const canAdd = !busy && submitName.trim() !== "" && !needsPlayer && seatHeld === null && !pairSameName;

  function submit() {
    return send(false);
  }

  /** Enter in the Name and Seed boxes adds the entrant, as the button does. The form has no submit button on
   *  purpose (Enter in the player search must not add), so nothing else turns Enter into an add. An input method choosing
   *  a candidate (`nameFieldEnterCommits`) is not an Enter. */
  function addOnEnter(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!nameFieldEnterCommits(e.key, e.nativeEvent.isComposing, e.nativeEvent.keyCode)) return;
    e.preventDefault();
    if (canAdd) void submit();
  }

  async function send(allowDuplicate: boolean) {
    // Single flight: a second tap reaches the SAME handler before `busy` re-renders the button disabled, and while the
    // eligibility dialog waits on the organiser the panel is not busy at all (BUG 7).
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    setAddedName(null);
    const added = submitName.trim();
    const body = request();
    try {
      const res = await onSubmit(allowDuplicate ? { ...body, allow_duplicate: true } : body);
      // A taken name keeps the form as typed, under the question.
      if (isDuplicateName(res)) {
        setTaken({ request: JSON.stringify(body), name: res.duplicateName });
        return;
      }
      setTaken(null);
      // `undefined` is every way an add does not land (refused, cancelled): nothing to confirm.
      if (res !== undefined) setAddedName(added);
      setName("");
      setNameTouched(false);
      setSeed("");
      setMemberIds([]);
      setPairSeats([]);
      setSeatQuery("");
      setNewNote(null);
    } finally {
      submitInFlight.current = false;
    }
  }

  // G5 pair, team and individual forms (option B): ONE picker for every kind, written inline (not a child component) so the hook
  // harness reads it. The seats on top (a pair's two, empty until filled; a team's squad, as many as it takes; an individual's one,
  // there once picked), a search box that says how many players there are, the three most recently added players as chips (a
  // search lists up to five matches from all of them), and "+ New player" opening the New player panel with the search text as the
  // name.
  const ids = seatedIds(kind as EntrantKind);
  const seatsLabel = msg(isPair ? "entrants.add.pairPlayers" : isTeam ? "entrants.add.members" : "entrants.add.player");
  const seatedPicker = (
    <fieldset className="min-w-0 space-y-2 [min-inline-size:0]" data-testid={ids.root}>
      <legend className="label">{seatsLabel}</legend>
      <ul
        className={isPair ? "grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1" : "flex min-w-0 flex-wrap gap-2 empty:hidden"}
        aria-label={seatsLabel}
      >
        {(isPair ? [0, 1] : seatList.map((_, i) => i)).map((i) => {
          const seat = seatList[i];
          return seat ? (
            <li
              key={seat.id}
              data-testid={ids.seatBox(i + 1)}
              data-filled="true"
              data-person={seat.id}
              className="flex min-w-0 max-w-full items-center gap-1 rounded-full border border-purple-500 bg-purple-50 py-0.5 pl-3 pr-0.5 text-sm text-purple-700"
            >
              <span className="min-w-0 flex-1 truncate">{seat.name}</span>
              <button
                type="button"
                data-testid={ids.remove(i + 1)}
                aria-label={msg("entrants.add.pairRemove", { name: seat.name })}
                onClick={() => unseatPlayer(seat.id)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-lg leading-none text-purple-600 max-md:h-11 max-md:w-11 transition hover:bg-purple-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300"
              >
                <span aria-hidden="true">&times;</span>
              </button>
            </li>
          ) : (
            <li
              key={`empty-${i}`}
              data-testid={ids.seatBox(i + 1)}
              data-filled="false"
              className="flex min-h-10 min-w-0 items-center rounded-full border border-dashed border-slate-300 px-3 text-sm text-slate-400"
            >
              <span className="min-w-0 truncate">{msg(i === 0 ? "entrants.add.pairPlayer1" : "entrants.add.pairPlayer2")}</span>
            </li>
          );
        })}
      </ul>
      {isTeam && seatList.length > 0 && (
        <p className="min-w-0 text-xs text-slate-500" data-testid={ids.selected}>
          {msgPlural("entrants.add.selected", seatList.length)}
        </p>
      )}
      <input
        value={seatQuery}
        onChange={(e) => setSeatQuery(e.target.value)}
        className="input w-full"
        aria-label={msg("entrants.add.searchPlayers")}
        placeholder={persons.length > 0 ? msgPlural("entrants.add.pairSearch", persons.length) : msg("entrants.add.searchPlayers")}
        data-testid={ids.search}
      />
      <div className="flex min-w-0 flex-wrap gap-1.5" data-testid={ids.chips}>
        {seatChips.chips.map((p) => {
          const holder = heldBy(p.id)[0];
          // The seats are all there is: once they are full (a pair's two, a team's squad maximum) the rest are greyed until one is removed.
          const blocked = seatsFull;
          return (
            <button
              key={p.id}
              type="button"
              data-person={p.id}
              disabled={blocked || holder !== undefined}
              onClick={() => seatPlayer(p)}
              className={`max-w-full truncate rounded-full border px-3 py-1.5 text-xs transition max-md:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 ${
                holder
                  ? "cursor-not-allowed border-dashed border-slate-300 bg-slate-50 text-slate-500"
                  : blocked
                    ? "cursor-not-allowed border-slate-200 text-slate-300"
                    : "border-slate-200 text-slate-600 hover:border-purple-300 hover:bg-purple-50"
              }`}
            >
              {p.full_name}
              {holder && heldByNote(msg, holder)}
            </button>
          );
        })}
        {personsReady && persons.length === 0 && !personsFailed && <span className="text-xs text-slate-400">{msg("entrants.add.noPlayers")}</span>}
        {seatQuery.trim() !== "" && seatChips.total === 0 && (
          <span className="text-xs text-slate-400" data-testid={ids.noMatch}>
            {msg("entrants.add.pairNoMatch")}
          </span>
        )}
      </div>
      <div className="min-w-0 border-t border-slate-100 pt-2" data-testid={ids.newBox}>
        <div className="flex justify-end">
          <button
            ref={openButton}
            type="button"
            data-testid={ids.newOpen}
            aria-haspopup="dialog"
            onClick={openPanel}
            disabled={seatsFull || !personsReady}
            className="btn btn-ghost min-h-11"
          >
            {`+ ${msg("entrants.add.newPlayer.label")}`}
          </button>
        </div>
        {/* What the panel said when it shut (the panel itself shows the note while it is open); focus lands here when a
            create filled the last seat and the button went off. */}
        <p
          ref={noteLine}
          tabIndex={-1}
          role="status"
          data-testid={panelOpen ? undefined : ids.newNote}
          data-tone={panelOpen ? undefined : newNote?.tone}
          className={`mt-1 min-w-0 break-words text-xs empty:hidden ${newNote?.tone === "error" ? "text-red-600" : "text-emerald-600"}`}
        >
          {panelOpen ? null : newNote?.text}
        </p>
      </div>
      {isPair && (
        <p className="min-w-0 break-words text-xs text-slate-500" data-testid="entrants-add-pair-hint">
          {msg("entrants.add.pairNameHint")}
        </p>
      )}
      {seatHeld?.holder && (
        <p role="status" data-testid={ids.held} className="min-w-0 break-words text-xs text-red-600">
          {heldSentence(msg, seatHeld.seat.name, seatHeld.holder)}
        </p>
      )}
      {pairSameName && (
        <p role="status" data-testid="entrants-add-pair-same" className="min-w-0 break-words text-xs text-red-600">
          {msg("entrants.add.pairSameName")}
        </p>
      )}
      {personsFailed && (
        <div role="alert" data-testid={ids.loadFailed} className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-red-600">
          <span className="min-w-0">{msg("entrants.add.pairLoadFailed")}</span>
          {onRetryPersons && (
            <button type="button" data-testid={ids.retry} onClick={onRetryPersons} className="btn btn-ghost min-h-11 px-3 py-1 text-xs">
              {msg("entrants.add.newPlayer.retry")}
            </button>
          )}
        </div>
      )}
    </fieldset>
  );

  return (
    <div className="space-y-3">
      {/* Kind — chips when the division offers a choice (mirrors the Settings
          tab), a static caption when only one shape is allowed. */}
      {singleKind ? (
        <span className="inline-flex w-fit rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-600">
          {msg(ENTRANT_KIND_LABEL[kind as EntrantKind])}
        </span>
      ) : (
        <fieldset className="min-w-0 space-y-1.5 [min-inline-size:0]">
          <legend className="label">{msg("entrants.add.kind")}</legend>
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label={msg("entrants.add.kind")}
          >
            {entrantModel.kinds.map((k) => {
              const active = k === kind;
              return (
                <button
                  key={k}
                  type="button"
                  data-kind={k}
                  aria-pressed={active}
                  onClick={() => pickKind(k)}
                  className={`rounded-full border px-3 py-1 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 ${
                    active
                      ? "border-purple-600 bg-purple-600 text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:border-purple-300"
                  }`}
                >
                  {msg(ENTRANT_KIND_LABEL[k])}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      {/* A pair's two seats come first: its name follows them. */}
      {isPair && seatedPicker}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <label className="block min-w-0">
          <span className="label">{msg("entrants.add.name")}</span>
          <input
            value={nameValue}
            onChange={(e) => {
              setName(e.target.value);
              setNameTouched(true);
            }}
            onKeyDown={addOnEnter}
            data-testid="entrants-add-name"
            className="input w-full"
            placeholder={msg(
              isTeam
                ? "entrants.add.namePlaceholder.team"
                : isIndividual
                  ? "entrants.add.namePlaceholder.individual"
                  : "entrants.add.namePlaceholder.pair",
            )}
          />
        </label>
        <label className="block min-w-0">
          <span className="label">{msg("entrants.add.seed")}</span>
          <input
            type="number"
            min={1}
            // G5 #62: the range a seed can take is 1 to the field size (the entrants in it, plus this one). Not clamped, not
            // blocked: typing past it is still allowed, the box just no longer reports an empty range.
            max={fieldSize === undefined ? undefined : fieldSize + 1}
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
            onKeyDown={addOnEnter}
            className="input w-full"
          />
        </label>
      </div>

      {/* A team's squad follows its name, which the organiser types: the players are picked after it. An individual's one player
          sits there too: their name is the player's unless the organiser types another. */}
      {!isPair && seatedPicker}
      {panelOpen && (
        <NewPlayerDialog
          busy={creating}
          note={newNote}
          // It opens with what was searched for (the search found nobody, or the right name is not there yet).
          initialName={cleanPersonName(seatQuery)}
          onCreate={createNewPlayer}
          onClose={closePanel}
        />
      )}

      {lateJoinNotice !== null && (
        <p
          data-testid="entrants-americano-late-note"
          data-redraws={lateJoinNotice.redraws ? "true" : "false"}
          className="min-w-0 break-words rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-sm text-purple-800"
        >
          {lateJoinNotice.text}
        </p>
      )}
      {lateJoinPickHint && (
        <p data-testid="entrants-americano-late-pick" className="min-w-0 break-words text-xs text-slate-600">
          {msg("entrants.americanoLate.pickPerson")}
        </p>
      )}
      {/* The late join's own hint already says to pick a person: one line, never two. */}
      {needsPlayer && !lateJoinPickHint && (
        <p data-testid="entrants-add-needs-player" className="min-w-0 break-words text-xs text-slate-600">
          {msg("entrants.add.rotationNeedsPlayer")}
        </p>
      )}
      <button
        type="button"
        onClick={submit}
        disabled={!canAdd}
        data-testid="entrants-add-submit"
        className="btn btn-primary w-full sm:w-auto lg:w-full"
      >
        {busy ? msg("entrants.add.saving") : lateJoinNotice?.redraws ? msg("entrants.americanoLate.submit") : msg("entrants.add.submit")}
      </button>
      {asked !== null && (
        <DuplicateNameWarning
          question={msg("entrants.duplicate.addQuestion", { name: asked.name })}
          confirmLabel={msg("entrants.duplicate.addConfirm")}
          cancelLabel={msg("entrants.duplicate.cancel")}
          busy={busy}
          onConfirm={() => send(true)}
          onCancel={() => setTaken(null)}
        />
      )}
      <p
        role="status"
        data-testid={addedName !== null && submitName === "" ? "entrants-add-done" : undefined}
        className="min-w-0 break-words text-sm text-emerald-700 empty:hidden"
      >
        {addedName !== null && submitName === "" ? msg("entrants.add.added", { name: addedName }) : null}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CSV import
// ---------------------------------------------------------------------------

function parseCsv(text: string): CsvRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];
  const first = lines[0].toLowerCase();
  const hasHeader = first.includes("name");
  const headers = hasHeader ? first.split(",").map((h) => h.trim()) : ["name"];
  const rows: CsvRow[] = [];
  for (const line of lines.slice(hasHeader ? 1 : 0)) {
    const cells = line.split(",").map((c) => c.trim());
    const get = (key: string) => {
      const i = headers.indexOf(key);
      return i >= 0 ? cells[i] : undefined;
    };
    const name = hasHeader ? get("name") : cells[0];
    if (!name) continue;
    const row: CsvRow = { name };
    const dob = get("dob");
    if (dob) row.dob = dob;
    const gender = get("gender");
    if (gender && ["m", "f", "x"].includes(gender.toLowerCase())) {
      row.gender = gender.toLowerCase();
    }
    const team = get("team");
    if (team) row.team = team;
    const seed = get("seed");
    if (seed && Number.isInteger(Number(seed))) row.seed = Number(seed);
    const squad = get("squad_number") ?? get("number");
    if (squad && Number.isInteger(Number(squad))) row.squad_number = Number(squad);
    rows.push(row);
  }
  return rows;
}

function CsvImport({
  busy,
  personsReady,
  personsFailed,
  onRetryPersons,
  onImport,
}: {
  busy: boolean;
  /** Players has loaded: a file is matched against it, so the button is off until then (else every name looks new). */
  personsReady: boolean;
  /** Players failed to load: the import says so and offers Retry. */
  personsFailed: boolean;
  onRetryPersons: () => void;
  onImport: (rows: CsvRow[]) => void;
}) {
  const msg = useMsg();
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-picking the same file
    if (!file) return;
    const rows = parseCsv(await file.text());
    if (rows.length === 0) {
      setError(msg("entrants.import.noRows"));
      return;
    }
    setError(null);
    onImport(rows);
  }

  return (
    // `min-w-0` and a full-width error line: from `lg` this sits in a 20rem column (G5 #171), where the button, the sample link and a
    // sentence of refusal must wrap rather than push the card wider than its column.
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        onChange={onFile}
        className="hidden"
      />
      <button
        type="button"
        disabled={busy || !personsReady}
        onClick={() => fileRef.current?.click()}
        className="btn btn-ghost"
      >
        {busy ? msg("entrants.import.importing") : msg("entrants.import.button")}
      </button>
      <a
        href="/entrants-sample.csv"
        download
        className="text-xs text-purple-600 underline hover:text-purple-800"
      >
        {msg("entrants.import.sample")}
      </a>
      {error && <span className="min-w-0 basis-full break-words text-xs text-red-600">{error}</span>}
      {personsFailed && (
        <div
          role="alert"
          data-testid="entrants-import-load-failed"
          className="flex min-w-0 basis-full flex-wrap items-center gap-x-2 text-xs text-red-600"
        >
          <span className="min-w-0">{msg("entrants.import.loadFailed")}</span>
          <button type="button" onClick={onRetryPersons} className="btn btn-ghost min-h-11 px-3 py-1 text-xs">
            {msg("entrants.add.newPlayer.retry")}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Entrant row (+ expandable roster editor)
// ---------------------------------------------------------------------------

/** F4 — the badge route is multipart, so it can't ride apiV1 (which forces a
 *  JSON content-type); same raw-fetch pattern as the /me photo upload. */
async function badgeRequest(entrantId: string, file: File | null): Promise<void> {
  let res: Response;
  if (file) {
    const form = new FormData();
    form.append("file", file);
    res = await fetch(`/api/v1/entrants/${entrantId}/badge`, { method: "POST", body: form });
  } else {
    res = await fetch(`/api/v1/entrants/${entrantId}/badge`, { method: "DELETE" });
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null;
    throw new Error(body?.error?.message ?? `badge update failed (${res.status})`);
  }
}

/** Exported for the markup test. Renders the crest preview plus, when
 *  editable, upload/replace + remove controls. */
export function EntrantBadgeControl({
  entrant,
  logoUrl = null,
  canEdit,
  busy,
  onBadge,
}: {
  entrant: Pick<EntrantRow, "id" | "display_name" | "badge_url">;
  /** Resolved fallback (team logo / club crest) when no own badge is set. */
  logoUrl?: string | null;
  canEdit: boolean;
  busy: boolean;
  onBadge: (file: File | null) => void;
}) {
  const src = entrant.badge_url
    ? resolveEntrantBadge({ badge_url: entrant.badge_url })
    : (logoUrl ?? null);
  return (
    <div className="flex items-center gap-3">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="h-8 w-8 shrink-0 rounded-md border border-slate-200 object-cover" />
      ) : (
        <span
          aria-hidden
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-slate-100 text-xs font-semibold text-slate-500"
        >
          {entrant.display_name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="text-xs text-slate-500">Badge</span>
      {canEdit && (
        <>
          <label className="btn btn-ghost cursor-pointer px-2 py-1 text-xs">
            {entrant.badge_url ? "Replace" : "Upload"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              disabled={busy}
              aria-label={`Badge for ${entrant.display_name}`}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) onBadge(file);
              }}
            />
          </label>
          {entrant.badge_url && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onBadge(null)}
              className="btn btn-ghost px-2 py-1 text-xs text-red-600"
            >
              Remove
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** The entrant's name, editable in place at the top of an expanded card
 *  (2026-09-22 — `display_name` was set once at create and no screen could
 *  change it). Saves on blur, or Enter; the row header follows through the
 *  panel's `router.refresh()`. Nothing for a read-only viewer. Exported for the
 *  markup test.
 *
 *  Uncontrolled, and remounted by the caller on `key={name}`: a rename made
 *  ELSEWHERE — the roster editor's save renaming a pair whose name was derived
 *  from its people (`patchEntrant`) — must land in this field too, not leave it
 *  holding the old name for the next blur to write straight back. */
export function EntrantNameField({
  name,
  canEdit,
  onRename,
}: {
  name: string;
  canEdit: boolean;
  onRename: (next: string, allowDuplicate?: boolean) => Promise<DuplicateName | void> | void;
}) {
  const msg = useMsg();
  const input = useRef<HTMLInputElement>(null);
  // BUG 6: a save the server refused because another entrant holds the name. `next` stays in the field.
  const [taken, setTaken] = useState<{ next: string; name: string } | null>(null);
  // The field's OWN pending state, never the panel's (see `saveName`). Read-only
  // while its save is in flight, so nothing typed meanwhile is lost when the
  // saved name arrives and remounts the field.
  const [saving, setSaving] = useState(false);
  if (!canEdit) return null;
  const save = async (next: string, allowDuplicate?: boolean) => {
    setSaving(true);
    try {
      const refused = await (allowDuplicate ? onRename(next, true) : onRename(next));
      setTaken(isDuplicateName(refused) ? { next, name: refused.duplicateName } : null);
    } finally {
      setSaving(false);
    }
  };
  // A fragment, never a wrapper that comes and goes: the field is uncontrolled, and a remount would drop what was typed.
  return (
    <>
      {/* The cell this sits in spans the whole entrants table, which is wider than a phone and scrolls inside its card.
          `max-w-sm` alone let the field run 384px wide off a 320px screen; the viewport term keeps it inside the card's
          visible box (page gutter + card border + cell padding, both sides). */}
      <label className="mb-3 block min-w-0 max-w-[min(24rem,calc(100vw-4.5rem))]">
        <span className="label">{msg("entrants.row.name")}</span>
        <input
          ref={input}
          type="text"
          defaultValue={name}
          maxLength={ENTRANT_NAME_MAX}
          autoComplete="off"
          readOnly={saving}
          aria-busy={saving}
          onBlur={async (e) => {
            const next = nameFieldCommit(e.currentTarget.value, name);
            if (next === null) {
              e.currentTarget.value = name;
              setTaken(null);
              return;
            }
            // Already asked about: pressing the answer below blurs the field again.
            if (next === taken?.next) return;
            await save(next);
          }}
          onKeyDown={(e) => {
            if (nameFieldEnterCommits(e.key, e.nativeEvent.isComposing, e.nativeEvent.keyCode)) {
              e.currentTarget.blur();
            }
          }}
          className="input min-h-11 w-full text-sm"
          data-testid="entrant-name-field"
        />
      </label>
      {taken !== null && (
        <div className="-mt-1 mb-3 max-w-[min(24rem,calc(100vw-4.5rem))]">
          <DuplicateNameWarning
            question={msg("entrants.duplicate.renameQuestion", { name: taken.name })}
            confirmLabel={msg("entrants.duplicate.renameConfirm")}
            cancelLabel={msg("entrants.duplicate.cancel")}
            busy={saving}
            onConfirm={() => save(taken.next, true)}
            onCancel={() => {
              if (input.current) input.current.value = name;
              setTaken(null);
            }}
          />
        </div>
      )}
    </>
  );
}

/** Exported for tests only — nothing else imports it. The row's EXPANDED half
 *  (Sync from team squad, the roster's loading line) sits behind `open`, a
 *  `useState` this row owns, so `renderToStaticMarkup` can never reach it: it
 *  renders one frozen instant with no way to press the disclosure. Driving the
 *  row itself under `_hook-harness`'s dispatcher is the only way those two
 *  strings can be WITNESSED rendering rather than merely declared in a
 *  catalogue, which is the difference this repo keeps paying for. */
export function EntrantTableRow({
  entrant,
  logoUrl,
  canEdit,
  busy,
  persons,
  positionGroups,
  roles,
  entrantModel,
  eligibility,
  suspensions,
  otherTeamsFor,
  fieldSize,
  ordinal = null,
  deletable,
  removable = false,
  onRename,
  onPatch,
  onReinstate,
  onWithdraw,
  onDisqualify,
  onBadge,
  onSyncSquad,
  onDelete,
  onRemove,
}: {
  entrant: EntrantRow;
  logoUrl: string | null;
  canEdit: boolean;
  busy: boolean;
  persons: Person[];
  positionGroups: PositionGroup[];
  roles: RoleSpec[];
  entrantModel: EffectiveEntrantModel;
  /** RS011 — for the roster editor's MISSING_DOB/MISSING_GENDER chips. */
  eligibility: EntrantsPanelEligibility;
  suspensions?: { personName: string; remaining: number }[];
  otherTeamsFor: (personId: string, exceptEntrantId: string) => DivisionRosterRow[];
  /** G5 #62: the entrants in the field, so the seed box can say how high a seed goes. Absent, the box has no max. */
  fieldSize?: number;
  /** G5 #216: this entrant's place among the entrants still in the field that hold its name ("2 of 2"); null when its name is its own. */
  ordinal?: DuplicateOrdinal | null;
  /** Hard-delete offered only pre-setup (server enforces the same gate —
   *  `deleteEntrant`, entrants.ts). Once the division has started, Withdraw
   *  is the only removal path. */
  deletable: boolean;
  /** G5 #59: the server says this started division's delete would accept this entrant (`removableIds`). Offered in the opened card, not the action
   *  cell: a third inline button pushed the actions under the scroll fade at 768 once already (ruling 261). */
  removable?: boolean;
  /** The Name field's save: its own request, never the panel-wide busy. */
  onRename: (next: string, allowDuplicate?: boolean) => Promise<DuplicateName | void>;
  /** Resolves to the entrant the server answered with (its `members` are what a saved roster re-seeds the editor from), or
   *  undefined when the write was refused. */
  onPatch: (patch: Record<string, unknown>) => void | Promise<unknown>;
  /** Reinstate a withdrawn or disqualified entrant (P2 #256) - confirm handled upstream. */
  onReinstate: () => void;
  /** Withdraw with fixture surgery (spec 05 §5) — confirm handled upstream. */
  onWithdraw: () => void;
  /** Disqualify (ruling 258) - confirm handled upstream; sends `PATCH /entrants/{id}` `{ status: "disqualified" }`. */
  onDisqualify: () => void;
  onBadge: (file: File | null) => void;
  /** Replace the roster with the team's current squad (team entrants only —
   *  confirm handled upstream; returns the fresh members on success). */
  onSyncSquad?: () => Promise<{ members: Member[] } | undefined>;
  /** Hard delete (confirm handled upstream) — see `deletable`. */
  onDelete: () => void;
  /** Delete of a started division's never-played entrant (confirm handled upstream) — see `removable`. */
  onRemove?: () => void;
}) {
  const msg = useMsg();
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState<Member[] | null>(null);
  // RosterEditor seeds its own state from `members` once (useState(initial)) —
  // bump this key when a squad sync replaces the roster so the editor remounts
  // on the fresh list instead of showing the pre-sync one.
  const [rosterVersion, setRosterVersion] = useState(0);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && members === null) {
      try {
        const full = await apiV1<{ members: Member[] }>(`/api/v1/entrants/${entrant.id}`);
        setMembers(full.members);
      } catch {
        setMembers([]);
      }
    }
  }

  const withdrawn = entrant.status === "withdrawn" || entrant.status === "disqualified";
  const kindKey = labelKeyFor(ENTRANT_KIND_LABEL, entrant.kind);
  const statusKey = labelKeyFor(ENTRANT_STATUS_LABEL, entrant.status);
  // Said, never stored: the Name field below keeps `entrant.display_name`.
  const shownName = entrantLabel(msg, entrant.display_name, ordinal);

  return (
    <>
      <tr className={withdrawn ? "opacity-50" : ""}>
        <td className="px-4 py-2">
          <button
            type="button"
            onClick={toggle}
            data-testid="entrant-row-disclosure"
            className="flex items-center gap-2 text-left text-sm font-medium text-slate-800 hover:text-purple-700"
          >
            {(() => {
              const src = logoUrl ?? resolveEntrantBadge({ badge_url: entrant.badge_url });
              return src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={src} alt="" className="h-5 w-5 shrink-0 rounded object-cover" />
              ) : null;
            })()}
            {shownName}
            <span className="ml-1.5 text-xs text-slate-400">{open ? "▾" : "▸"}</span>
          </button>
          {suspensions && suspensions.length > 0 && (
            <span className="ml-2 align-middle">
              <SuspensionChip suspensions={suspensions} />
            </span>
          )}
        </td>
        {/* The VALUE, not just the header above it. The same kind words the
            add form's chips already print — one vocabulary per console. The
            raw value stays on the element: it is what a spec or a style map
            can key on once the text is four different words. */}
        <td className="px-4 py-2 text-sm text-slate-500" data-entrant-kind={entrant.kind}>
          {kindKey ? msg(kindKey) : entrant.kind}
        </td>
        <td className="px-4 py-2 text-sm text-slate-500">
          {canEdit ? (
            <input
              type="number"
              min={1}
              // A seed is a place in the field, so it goes no higher than the field is large. Never below 1: a row whose
              // whole field has withdrawn would otherwise read "min 1, max 0" again.
              max={fieldSize === undefined ? undefined : Math.max(1, fieldSize)}
              defaultValue={entrant.seed ?? ""}
              onBlur={(e) => {
                const v = e.target.value ? Number(e.target.value) : null;
                if (v !== entrant.seed) onPatch({ seed: v });
              }}
              // `.input`'s own padding loses to `px-2 py-1 text-xs` under
              // Tailwind's utilities layer (S13/#422 W11). `min-h-11` survives it.
              className="input min-h-11 w-16 px-2 py-1 text-xs"
              // The field has no visible label — its accessible name IS the
              // label, so an English one left every non-English screen-reader
              // user with an unnamed number box. `mobile.spec.ts` used to
              // select on this string; it is on the testid now.
              aria-label={msg("entrants.row.seedLabel", { name: shownName })}
              data-testid="entrant-row-seed"
            />
          ) : (
            (entrant.seed ?? "—")
          )}
        </td>
        <td className="px-4 py-2">
          {/* `entrantStatusStyle` and the `withdrawn` branch above both read
              the RAW value and keep doing so — only the printed word moves.
              `withdrawn-entrant-organiser.spec.ts` asserted on this cell's
              text to prove the server's own column; it reads the attribute
              now, which is the same claim in a form four locales share. */}
          <span
            className={`badge ${entrantStatusStyle(entrant.status)}`}
            data-entrant-status={entrant.status}
          >
            {statusKey ? msg(statusKey) : entrant.status}
          </span>
        </td>
        {canEdit && (
          <td className="px-4 py-2 text-right">
            <div className="flex justify-end gap-2">
              {withdrawn ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onReinstate}
                  data-testid="entrant-row-reinstate"
                  className="btn btn-ghost px-2 py-1 text-xs"
                >
                  {msg("entrants.row.reinstate")}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onWithdraw}
                    // `withdrawn-entrant-organiser.spec.ts` used to find this by
                    // the English word, and said so in a comment. On the testid
                    // now — see the Delete sibling below.
                    data-testid="entrant-row-withdraw"
                    className="btn btn-danger px-2 py-1 text-xs"
                  >
                    {msg("entrants.row.withdraw")}
                  </button>
                  {/* Ruling 261: offered only once the division has started - the SAME flag that hides Delete (`deletable`:
                      the division is still in setup). Before the start a disqualification is a bare status flip, which
                      Delete and Withdraw already cover, and a third button pushed Delete under the scroll fade at 768. */}
                  {!deletable && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onDisqualify}
                      // Ruling 258: the cascade existed server-side (T15) with no control that sent it; the match
                      // forfeit dialog's "disqualified" reason decides ONE match only.
                      data-testid="entrant-row-disqualify"
                      className="btn btn-danger px-2 py-1 text-xs"
                    >
                      {msg("entrants.row.disqualify")}
                    </button>
                  )}
                </>
              )}
              {deletable && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onDelete}
                  title={msg("entrants.row.deleteHint")}
                  // The walkthrough (`e2e/walkthrough/swiss-pre-start-field-change.spec.ts`)
                  // used to find this button by the English word that used to be
                  // hardcoded here. Now that the label is translated, the handle
                  // has to be something a Dutch organiser's console still carries.
                  data-testid="entrant-row-delete"
                  className="btn btn-danger px-2 py-1 text-xs"
                >
                  {msg("entrants.row.delete")}
                </button>
              )}
            </div>
          </td>
        )}
      </tr>
      {open && (
        <tr>
          <td colSpan={canEdit ? 5 : 4} className="bg-slate-50 px-4 py-3">
            <EntrantNameField
              key={entrant.display_name}
              name={entrant.display_name}
              canEdit={canEdit}
              onRename={onRename}
            />
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <EntrantBadgeControl
                entrant={entrant}
                logoUrl={logoUrl}
                canEdit={canEdit}
                busy={busy}
                onBadge={onBadge}
              />
              {canEdit && onSyncSquad && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const res = await onSyncSquad();
                    if (res) {
                      setMembers(res.members);
                      setRosterVersion((v) => v + 1);
                    }
                  }}
                  className="btn min-h-[44px] text-xs"
                  title={msg("entrants.row.syncSquadHint")}
                  // `enroll.spec.ts` used to find this by the English label.
                  data-testid="entrant-row-sync-squad"
                >
                  {msg("entrants.row.syncSquad")}
                </button>
              )}
              {canEdit && removable && onRemove && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onRemove}
                  className="btn btn-danger min-h-[44px] text-xs"
                  title={msg("entrants.row.removeHint")}
                  data-testid="entrant-row-remove"
                >
                  {msg("entrants.row.remove")}
                </button>
              )}
            </div>
            {members === null ? (
              <p className="text-xs text-slate-400" data-testid="entrant-row-roster-loading">
                {msg("entrants.row.loadingRoster")}
              </p>
            ) : (
              <RosterEditor
                key={rosterVersion}
                kind={entrant.kind}
                members={members}
                persons={persons}
                positionGroups={positionGroups}
                roles={roles}
                // W5 T10 fix round 1 (R12, I1): a departed PAIR's roster is frozen once play has started (the server refuses any
                // change), so its card shows the roster read-only - Reinstate first.
                canEdit={canEdit && !(withdrawn && entrant.kind === "pair")}
                busy={busy}
                allowCaptain={entrantModel.captain}
                allowSquadNumbers={entrantModel.squadNumbers}
                entrantModel={entrantModel}
                eligibility={eligibility}
                conflictsFor={(personId) => otherTeamsFor(personId, entrant.id)}
                onSave={async (next) => {
                  const res = await onPatch({
                    members: next.map((m) => ({
                      person_id: m.person_id,
                      squad_number: m.squad_number,
                      default_position_key: m.default_position_key,
                      is_captain: m.is_captain,
                      roles: m.roles,
                    })),
                  });
                  // Re-seed from the server's own answer: a pair that LOST a partner is withdrawn with its roster kept as it was
                  // (R12b), so the editor must not go on showing the staged one-partner roster.
                  const saved = (res as { members?: Member[] } | undefined)?.members;
                  if (Array.isArray(saved)) {
                    setMembers(saved);
                    setRosterVersion((v) => v + 1);
                  }
                }}
              />
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function entrantStatusStyle(status: string): string {
  if (status === "confirmed") return "bg-emerald-100 text-emerald-700";
  if (status === "withdrawn") return "bg-slate-100 text-slate-500";
  if (status === "disqualified") return "bg-red-100 text-red-600";
  return "bg-sky-100 text-sky-700";
}

export function RosterEditor({
  members: initial,
  persons,
  positionGroups,
  roles,
  canEdit,
  busy,
  kind,
  allowCaptain,
  allowSquadNumbers,
  entrantModel,
  eligibility,
  conflictsFor,
  onSave,
}: {
  members: Member[];
  persons: Person[];
  positionGroups: PositionGroup[];
  roles: RoleSpec[];
  canEdit: boolean;
  busy: boolean;
  /** Entrant kind — only a team roster shows captain + squad number. */
  kind: string;
  /** Whether the division's effective model allows a captain marker. */
  allowCaptain: boolean;
  /** Whether the division's effective model allows squad numbers. */
  allowSquadNumbers: boolean;
  /** Effective model — supplies the team member cap for the picker gate. */
  entrantModel: EffectiveEntrantModel;
  /** RS011 — division columns for the MISSING_DOB/MISSING_GENDER chips
   *  below (`requiresDob`/`requiresGender`, `@/lib/registration-rules` — the
   *  SAME predicates the server-side gate evaluates against). */
  eligibility: EntrantsPanelEligibility;
  /** Other entrants IN THIS DIVISION a person is already on (UI5 item 3: one team per division - a held member blocks
   *  Save until removed, and a held candidate is not suggested). */
  conflictsFor: (personId: string) => DivisionRosterRow[];
  onSave: (members: Member[]) => void;
}) {
  const msg = useMsg();
  const [members, setMembers] = useState(initial);
  const [filter, setFilter] = useState("");
  const [dirty, setDirty] = useState(false);
  // Captain + squad numbers are team concepts, and each is independently
  // switchable in the division's entrant settings.
  const teamish = kind === "team";
  const atCap = members.length >= entrantKindCap(kind, entrantModel);
  // RS011: whether THIS division's rules even care about dob/gender at all —
  // a chip on a division with no age band or category restriction would be
  // noise nobody can act on (there is nothing to be missing FOR).
  const needsDob = requiresDob(eligibility);
  const needsGender = requiresGender(eligibility);

  function update(i: number, patch: Partial<Member>) {
    setMembers((prev) => prev.map((m, j) => (j === i ? { ...m, ...patch } : m)));
    setDirty(true);
  }

  const memberIds = new Set(members.map((m) => m.person_id));
  // The picker's rule (UI5 item 3): a person on another team of the division is not suggested; a search finds them,
  // disabled and labelled with the team.
  const candidates = persons
    .filter((p) => !memberIds.has(p.id))
    .filter((p) => (filter ? p.full_name.toLowerCase().includes(filter.toLowerCase()) : conflictsFor(p.id).length === 0))
    .slice(0, 6);

  // UI5 item 3 (owner, 2026-11-03): one person, one team per division. A member still on another team here (a roster
  // saved before the rule) blocks Save until they are removed - the server refuses that save (409 PERSON_ON_OTHER_TEAM).
  const conflicts = members
    .map((m) => ({ id: m.person_id, name: m.full_name, on: conflictsFor(m.person_id) }))
    .filter((c) => c.on.length > 0);

  return (
    // The roster editor's own box. Named because the members and the
    // add-player SUGGESTIONS live in one subtree, and a page-wide text probe
    // cannot tell "on the roster" from "offered for the roster" — which is
    // exactly how enroll.spec.ts once asserted a roster that was empty.
    <div className="space-y-3" data-testid="entrant-roster">
      {conflicts.length > 0 && (
        <div
          data-testid="entrant-roster-held"
          role="alert"
          className="space-y-1 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          {conflicts.map((c) => (
            <p key={c.id}>
              {c.on.every(entersOnTheirOwn)
                ? msg("entrants.roster.alreadyEntered", { name: c.name })
                : msg("entrants.roster.onOtherTeam", {
                    name: c.name,
                    team: c.on.filter((o) => !entersOnTheirOwn(o)).map((o) => o.entrant_name).join(", "),
                  })}
            </p>
          ))}
        </div>
      )}
      {members.length === 0 && (
        <p className="text-xs text-slate-400">No players on this roster.</p>
      )}
      {members.map((m, i) => (
        <div key={m.person_id} className="flex flex-wrap items-center gap-2 text-xs">
          <span className="w-40 truncate font-medium text-slate-700">
            {m.full_name}
            {conflictsFor(m.person_id)[0] && heldByNote(msg, conflictsFor(m.person_id)[0]!)}
          </span>
          {/* RS011: MISSING_DOB/MISSING_GENDER — amber, advisory, never a
              block (the organiser-side gate treats these two codes as
              warnings). Shown only when the division's own rules actually
              need the field (needsDob/needsGender) AND this member lacks
              it. */}
          {needsDob && !m.dob && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">
              {msg("divset.entrants.warning.missingDob")}
            </span>
          )}
          {needsGender && !m.gender && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">
              {msg("divset.entrants.warning.missingGender")}
            </span>
          )}
          {teamish && allowSquadNumbers && (
            <input
              type="number"
              min={0}
              placeholder="No."
              disabled={!canEdit}
              value={m.squad_number ?? ""}
              onChange={(e) =>
                update(i, { squad_number: e.target.value ? Number(e.target.value) : null })
              }
              className="input min-h-11 w-16 px-2 py-1 text-xs"
              aria-label={`Squad number for ${m.full_name}`}
            />
          )}
          {positionGroups.length > 0 && (
            <select
              disabled={!canEdit}
              value={m.default_position_key ?? ""}
              onChange={(e) => update(i, { default_position_key: e.target.value || null })}
              className="select min-h-11 w-36 px-2 py-1 text-xs"
              aria-label={`Position for ${m.full_name}`}
            >
              <option value="">position…</option>
              {positionGroups.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.name}
                </option>
              ))}
            </select>
          )}
          {teamish && allowCaptain && (
            <label className="flex items-center gap-1 text-slate-500">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={m.is_captain}
                onChange={(e) => {
                  // Captain is unique — setting it clears the others.
                  setMembers((prev) =>
                    prev.map((mm, j) => ({
                      ...mm,
                      is_captain: j === i ? e.target.checked : false,
                    })),
                  );
                  setDirty(true);
                }}
              />
              captain
            </label>
          )}
          {/* `captain` has its own dedicated checkbox above; don't render it
              again as a generic role (some sport specs list it in roles). */}
          {roles.filter((r) => r.key !== "captain").map((r) => (
            <label key={r.key} className="flex items-center gap-1 text-slate-500">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={m.roles.includes(r.key)}
                onChange={(e) =>
                  update(i, {
                    roles: e.target.checked
                      ? [...m.roles, r.key]
                      : m.roles.filter((k) => k !== r.key),
                  })
                }
              />
              {r.name ?? r.key}
            </label>
          ))}
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setMembers((prev) => prev.filter((_, j) => j !== i));
                setDirty(true);
              }}
              className="text-red-500 hover:underline"
            >
              {msg("entrants.roster.remove")}
            </button>
          )}
        </div>
      ))}

      {canEdit && (
        // `atCap` only hides the ADD affordances (find/candidates) — Save
        // must stay reachable at exactly cap size (e.g. a pair back at 2/2
        // after a remove+re-add), or the only way off this screen is to
        // discard the edit. This footer used to be one block gated on
        // `!atCap`, which made Save disappear the moment a roster returned
        // to full.
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2">
          {!atCap && (
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={msg("entrants.roster.findPlayer")}
              className="input min-h-11 w-44 px-2 py-1 text-xs"
            />
          )}
          {!atCap && candidates.map((p) => {
            const holder = conflictsFor(p.id)[0];
            return (
              <button
                key={p.id}
                type="button"
                data-person={p.id}
                disabled={holder !== undefined}
                onClick={() => {
                  if (holder) return; // held by another team: never added, whatever reached the handler
                  setMembers((prev) => {
                    // A rapid double-click (or a stale `candidates` list mid-render)
                    // can fire this before the person drops out of the suggestions —
                    // without this guard the same person_id lands twice in `members`,
                    // and the server's unique (entrant_id, person_id) constraint
                    // turns the save into a raw 500 instead of a clean validation error.
                    if (prev.some((m) => m.person_id === p.id)) return prev;
                    return [
                      ...prev,
                      {
                        person_id: p.id,
                        full_name: p.full_name,
                        dob: p.dob,
                        gender: p.gender,
                        squad_number: null,
                        default_position_key: null,
                        is_captain: false,
                        roles: [],
                      },
                    ];
                  });
                  setDirty(true);
                }}
                className={`rounded-full border px-2 py-0.5 text-xs ${
                  holder
                    ? "cursor-not-allowed border-dashed border-slate-300 bg-slate-50 text-slate-500"
                    : "border-slate-200 text-slate-500 hover:border-purple-300"
                }`}
              >
                {holder ? p.full_name : `+ ${p.full_name}`}
                {holder && heldByNote(msg, holder)}
              </button>
            );
          })}
          <div className="flex-1" />
          <button
            type="button"
            disabled={busy || !dirty || conflicts.length > 0}
            onClick={() => onSave(members)}
            className="btn btn-primary px-3 py-1 text-xs"
          >
            {msg("entrants.roster.save")}
          </button>
        </div>
      )}
    </div>
  );
}
