export const dynamic = "force-dynamic";
// Player home (PROMPT-53, doc 16 §1.3): the claimed player's locker room — a
// profile header, then tabs: matches with RSVP, stats, teams, settings, and
// officiating for an official (spec 2026-12-22 player home, Part 1). This file
// reads the data and says what goes where; each tab is its own component.
// Deliberately NOT org-scoped and NO org nav: a player may belong to three
// clubs and none of their consoles. All plans, free included.
import { redirect } from "next/navigation";
import { getActiveOrgId, getCurrentSession, getUserOrgs } from "@/lib/auth";
import { routes, searchOf } from "@/lib/routes";
import { isEditorRole } from "@/lib/types";
import { lichessFlashKey } from "@/lib/lichess-link";
import {
  getMySuspensions,
  listMyCareerStats,
  listMyFixtures,
  listMyPersons,
  listMyPlayerStats,
} from "@/server/usecases/me";
import { getMyOfficiating, listPendingOfficiatingClaims } from "@/server/usecases/me-officiating";
import { myMarksAverage } from "@/server/usecases/official-marks";
import { LAST_RESULT_WORDS } from "@/components/ladder/last-result";
import { LaddersTab } from "@/components/me/ladders/ladders-tab";
import { MatchesTab } from "@/components/me/matches-tab";
import { MeHeader } from "@/components/me/me-header";
import { MeTabs, type MeTabBadge } from "@/components/me/me-tabs";
import { nextSteps } from "@/components/me/next-steps";
import { defaultMeTab, meCounts, meTabsFor, onlyOfficiates, type MeTab } from "@/components/me/me-tabs-model";
import { OfficiatingLane } from "@/components/me/officiating-lane";
import { PendingInvites } from "@/components/me/pending-invites";
import { ProfileShareProvider, ShareProfileButton } from "@/components/me/profile-share";
import { SettingsTab } from "@/components/me/settings-tab";
import { StatsTab } from "@/components/me/stats-tab";
import { SuspensionsLane } from "@/components/me/suspensions-lane";
import { TeamsTab } from "@/components/me/teams-tab";
import { getMyPlayerProfile } from "@/server/usecases/player-profile";
import { listMyQuickMatches } from "@/server/usecases/quick-match-home";
import { myLadders } from "@/server/usecases/ladder-selfserve";
import { log } from "@/server/logger";
import { lichessConfigured } from "@/lib/oauth";
import { myLichessLink } from "@/server/usecases/me-lichess";
import { LogoutButton } from "@/components/logout-button";
import { PlayerAppSwitch } from "@/components/player-app-switch";
import { RunYourOwnCta } from "@/components/run-your-own-cta";
import { ViewerTzProvider } from "@/components/client-time";
import { resolveLocale } from "@/lib/resolve-locale";
import type { ReactNode } from "react";
import { getDictionary, plural, t } from "@/lib/i18n";
import { pickDictPrefixes } from "@/lib/i18n-subset";
import { DictProvider } from "@/components/i18n/dict-provider";

export default async function MePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; claimed?: string; lichess?: string }>;
}) {
  // The session, not just the user: a staff impersonation sees the person's quick matches without their links (T6 review m3).
  const session = await getCurrentSession();
  // With its query: an officiating email opens a tab, and signing in has to come back to that one.
  if (!session) redirect(`/login?next=${encodeURIComponent(routes.me() + searchOf(await searchParams))}`);
  const user = session.user;
  const locale = await resolveLocale();
  const [dict, ui, publicDict] = await Promise.all([
    getDictionary(locale, "console"),
    getDictionary(locale, "ui"),
    getDictionary(locale, "public"),
  ]);
  const [
    { upcoming, results, teams },
    officiating,
    pendingOfficiatingClaims,
    persons,
    stats,
    career,
    orgs,
    activeOrgId,
    mySuspensions,
    myAverage,
    lichessCard,
    quickMatches,
    playerProfile,
    { ladders, waiting },
  ] = await Promise.all([
      listMyFixtures(user.id),
      getMyOfficiating(user.id),
      // Pending invites run regardless of is_official (PROMPT-57 v11.1) — a
      // brand-new official with no linked row yet still needs to see (and
      // accept) their very first invite.
      listPendingOfficiatingClaims(user.email),
      listMyPersons(user.id),
      listMyPlayerStats(user.id),
      // S9/#418 — the Stats tab's cards: cross-org per-sport rollup,
      // same no-recompute snapshot read as listMyPlayerStats just above.
      listMyCareerStats(user.id),
      // Dual-role seam: organisers who are also players get a door back.
      // Read-only resolve — resolveActiveOrg repairs the cookie, which a
      // Server Component render is not allowed to do.
      getUserOrgs(user.id),
      getActiveOrgId(),
      getMySuspensions(user.id),
      // The official's own cross-org average (D4) — null below 3 marks.
      myMarksAverage(user.id),
      // The Lichess card (T16): shown to every signed-in player (owner 2026-11-18) — what it needs is the player's own
      // link state, not a club.
      myLichessLink(user.id),
      // Quick match plan 3 T6: the quick matches this person saved (spec §7.7), in the platform's system org, never theirs (C9).
      listMyQuickMatches(user.id, { links: !session.impersonated }),
      // Whether they may share a public profile, and whether its link is on.
      getMyPlayerProfile(user.id),
      // The ladders they are on (W7b PR 2). One that cannot be read costs the page its tab, never the rest of it.
      myLadders(user.id).catch((err: unknown) => {
        log.error({ err }, "player home: the ladders could not be read; the page has no Ladders tab");
        return { ladders: [], waiting: 0 };
      }),
    ]);
  const activeOrg = orgs.find((o) => o.id === activeOrgId) ?? orgs[0] ?? null;
  const { claimed, lichess } = await searchParams;
  // T20 fix round 1 (m5): a Lichess linking flow with no `next` lands here — the start's refusal for a club not
  // offered online chess, and every callback outcome — so the player home says what happened (lib/lichess-link.ts).
  const lichessKey = lichessFlashKey(lichess);
  const lichessState = {
    linkedUsername: lichessCard.linkedUsername,
    needsReconsent: lichessCard.needsReconsent,
    configured: lichessConfigured(),
  };
  const panels: Record<MeTab, { label: string; panel: ReactNode; badge?: MeTabBadge }> = {
    matches: {
      label: t(ui, "me.tab.matches"),
      panel: (
        <MatchesTab
          ui={ui}
          upcoming={upcoming}
          results={results}
          teamsCount={teams.length}
          quickMatches={quickMatches}
          steps={nextSteps({ orgs, activeOrgId, persons, lichess: lichessState, locale })}
          ladderMatches={new Set(ladders.flatMap((l) => l.challenges.map((c) => c.fixture_id)))}
        />
      ),
    },
    ladders: {
      label: t(ui, "me.tab.ladders"),
      badge: { count: waiting, label: plural(ui, "me.tab.waiting", waiting, locale) },
      panel: <LaddersTab ladders={ladders} publicWords={pickDictPrefixes(publicDict, LAST_RESULT_WORDS)} readOnly={session.impersonated} />,
    },
    stats: {
      label: t(ui, "me.tab.stats"),
      panel: <StatsTab ui={ui} locale={locale} career={career} stats={stats} />,
    },
    teams: { label: t(ui, "me.tab.teams"), panel: <TeamsTab ui={ui} locale={locale} teams={teams} /> },
    settings: {
      label: t(ui, "me.tab.settings"),
      panel: <SettingsTab persons={persons} readOnly={session.impersonated} lichess={lichessState} />,
    },
    officiating: {
      label: t(ui, "me.off.title"),
      panel: (
        <OfficiatingLane
          assignments={officiating.assignments}
          completed={officiating.completed}
          blackouts={officiating.blackouts}
          myAverage={myAverage}
        />
      ),
    },
  };

  return (
    <ViewerTzProvider tz={user.timezone}>
      <DictProvider dict={ui} locale={locale}>
      <header className="app-gantry">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4">
          {/* Same brand mark as the console gantry (nav.tsx) — the player
              home is the same product, not a text-only cousin. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-wide-night.png" alt="Seazn Sports" className="h-7 w-auto shrink-0" />
          {/* Unplanned fix (S9/#418): this row is a single non-wrapping flex
              line, so at 320px the eyebrow and the display name pushed the
              sign-out button 41px past the viewport and the whole page
              scrolled sideways. Both are decorative here — the eyebrow
              re-states the page you are on, and your own name on your own
              page tells you nothing — so they step aside below `sm` and the
              two real controls (the switch, sign out) keep their room.
              Nothing changes at or above 640px.

              `sr-only`, not `hidden`: both are still announced to a screen
              reader at every width — it is the visual line that has no room,
              not the information. */}
          <span className="sr-only text-sm text-cream/60 sm:not-sr-only sm:inline">
            {t(ui, "me.eyebrow")}
          </span>
          <div className="flex-1" />
          {activeOrg && (
            <PlayerAppSwitch
              current="player"
              playerHref={routes.me()}
              appHref={routes.orgHome(activeOrg.slug)}
              labels={{
                label: t(dict, "nav.switch.label"),
                player: t(dict, "nav.switch.player"),
                app: t(dict, "nav.switch.app"),
              }}
            />
          )}
          <span className="sr-only text-xs text-cream/60 sm:not-sr-only sm:inline">
            {user.display_name}
          </span>
          <LogoutButton label={t(dict, "nav.signOut")} />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8">
        {claimed && (
          <p className="mb-6 rounded-lg bg-lime-100 px-4 py-3 text-sm font-medium text-lime-900">
            {t(ui, "me.claimed")}
          </p>
        )}
        {lichessKey && (
          <p
            role="status"
            data-testid="me-lichess-flash"
            data-tone={lichess === "linked" ? "ok" : "error"}
            className={`mb-6 rounded-lg px-4 py-3 text-sm font-medium ${
              lichess === "linked" ? "bg-lime-100 text-lime-900" : "bg-red-50 text-red-700"
            }`}
          >
            {t(ui, lichessKey)}
          </p>
        )}
        {/* The page's own name, for a screen reader and the heading outline: what is painted large is the player's. */}
        <h1 className="sr-only">{t(ui, "me.eyebrow")}</h1>
        <ProfileShareProvider profile={playerProfile} persons={persons} readOnly={session.impersonated}>
          <MeHeader
            name={user.display_name}
            photo={persons.find((p) => p.photo !== null)?.photo ?? null}
            counts={meCounts(persons, career)}
            onlyOfficiates={onlyOfficiates(officiating.is_official, persons)}
            ui={ui}
            locale={locale}
            action={<ShareProfileButton />}
          />

          {/* What needs attention, whichever tab is open: an active ban (SPEC-1), and an invite to officiate (v11.1) - the
              only place on the page an invite shows. */}
          <SuspensionsLane suspensions={mySuspensions} />
          {pendingOfficiatingClaims.length > 0 && <PendingInvites claims={pendingOfficiatingClaims} />}

          <MeTabs
            label={t(ui, "me.eyebrow")}
            tabs={meTabsFor({ isOfficial: officiating.is_official, onLadder: ladders.length > 0 }).map((key) => ({ key, ...panels[key] }))}
            fallback={defaultMeTab(officiating.is_official, persons, waiting)}
          />
        </ProfileShareProvider>

        {/* Growth seam (PROMPT-53): every claimed player is a future
            organiser. Quiet, last, once, and only when they run nothing yet. */}
        {!orgs.some((o) => isEditorRole(o.role)) && (
          <RunYourOwnCta label={t(ui, "me.runYourOwn.title")} cta={t(ui, "me.runYourOwn.cta")} />
        )}
      </main>
      </DictProvider>
    </ViewerTzProvider>
  );
}
