// What somebody with no match on /me can do now (spec 2026-12-22 player home, Part 1, the new player): on the Matches tab, under
// the line that says there is none. Only what is open to this account and not done yet. Running an event of their own is not one
// of them: the page's last line offers it, to whoever runs none (`RunYourOwnCta`).
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { meTabHref } from "@/components/me/me-tabs-model";
import { t } from "@/lib/i18n";
import type { Dict } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import { routes } from "@/lib/routes";
import { isEditorRole, type OrgRole } from "@/lib/types";
import type { MyPerson } from "@/server/usecases/me";

export interface NextStep {
  title: MessageKey;
  href: string;
  /** Which club, where the step is about one. */
  detail?: string;
}

export function nextSteps(at: {
  orgs: readonly { id: string; slug: string; name: string; role: OrgRole }[];
  activeOrgId: string | null;
  persons: readonly Pick<MyPerson, "hasPhotoFeature" | "photo" | "consent_locked">[];
  lichess: { configured: boolean; linkedUsername: string | null };
  locale: string;
}): NextStep[] {
  const steps: NextStep[] = [];
  // Owners and admins: a viewer runs nothing there. The club they were last in, where they run that one.
  const runs = at.orgs.filter((o) => isEditorRole(o.role));
  const org = runs.find((o) => o.id === at.activeOrgId) ?? runs[0];
  if (org) steps.push({ title: "me.steps.events", href: routes.orgHome(org.slug), detail: org.name });
  steps.push({ title: "me.steps.quickMatch", href: routes.quickMatchSetup(at.locale) });
  // A record that can carry a photo, is the player's to change, and has none; one photo anywhere is the one the page shows.
  if (at.persons.every((p) => p.photo === null) && at.persons.some((p) => p.hasPhotoFeature && !p.consent_locked)) {
    steps.push({ title: "me.steps.photo", href: meTabHref("settings") });
  }
  if (at.lichess.configured && at.lichess.linkedUsername === null) {
    steps.push({ title: "me.steps.lichess", href: meTabHref("settings") });
  }
  return steps;
}

export function NextSteps({ steps, ui }: { steps: readonly NextStep[]; ui: Dict }) {
  return (
    <section data-testid="me-steps" className="mb-8">
      <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-400">{t(ui, "me.steps.title")}</h2>
      <ul className="card overflow-hidden">
        {steps.map((step) => (
          <li key={step.title} className="border-t border-purple-100 first:border-t-0">
            <Link
              href={step.href}
              className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-purple-50 focus-visible:-outline-offset-2!"
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block text-sm font-medium text-slate-800">{t(ui, step.title)}</span>
                {step.detail && <span className="mt-0.5 block text-xs text-slate-500">{step.detail}</span>}
              </span>
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-slate-400" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
