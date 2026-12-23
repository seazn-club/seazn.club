"use client";

// Whether an official has a login of their own, and, for an editor, inviting them to one, taking the invite back and unlinking it.
import { useState } from "react";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import { useConfirm } from "@/components/ui/confirm-provider";
import { OfficialInviteDialog, useOfficialWrites } from "@/components/v2/official-dialogs";
import { Section } from "@/components/v2/official-page/section";
import { Chip } from "@/components/v2/officials-shared";
import { apiV1 } from "@/lib/client-v1";
import { fmtPublicDate } from "@/lib/format";
import type { ViewerPlan } from "@/lib/viewer-plan";

export function OfficialLogin({
  official,
  personId,
  isPlayer,
  claimed,
  invite,
  viewerPlan,
  canEdit,
}: {
  /** `email`: null for a viewer, whose page does not get it. */
  official: { id: string; display_name: string; email: string | null };
  /** The record that has the login or the invite. */
  personId: string | null;
  /** That record is a player's: the login is the one they have as a player. */
  isPlayer: boolean;
  claimed: boolean;
  /** The open one: the day it was sent, and whether its email is known not to have arrived. */
  invite: { on: string; notDelivered: boolean } | null;
  viewerPlan: ViewerPlan;
  canEdit: boolean;
}) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const confirm = useConfirm();
  const [inviting, setInviting] = useState(false);
  const { busy, refusal, write } = useOfficialWrites(viewerPlan);

  async function unlink() {
    const sure = await confirm({
      title: msg("officials.page.unlink.title", { name: official.display_name }),
      body: isPlayer ? `${msg("officials.page.unlink.body")} ${msg("officials.page.unlink.player")}` : msg("officials.page.unlink.body"),
      confirmLabel: msg("claim.unlink"),
      cancelLabel: msg("officials.cancel"),
      tone: "danger",
      size: "touch",
    });
    if (sure) await write(() => apiV1(`/api/v1/persons/${personId}/unlink`, { method: "POST" }));
  }
  const withdraw = () => write(() => apiV1(`/api/v1/persons/${personId}/claim-invites`, { method: "DELETE" }));

  const day = invite && fmtPublicDate(locale, "UTC", `${invite.on}T12:00:00Z`, { day: "numeric", month: "short" });
  const [state, says] = claimed
    ? [<Chip key="state" tone="emerald">{msg("officials.linked")}</Chip>, "officials.page.login.linked" as const]
    : invite
      ? [
          <Chip key="state" tone="amber">{msg("officials.list.login.invited", { day: day! })}</Chip>,
          invite.notDelivered ? ("officials.page.login.notDelivered" as const) : ("officials.page.login.invited" as const),
        ]
      : [<Chip key="state" tone="plain">{msg("officials.list.filter.notInvited")}</Chip>, "officials.page.login.none" as const];
  return (
    <Section id="login" title={msg("officials.list.col.login")} aside={state}>
      <p className={`text-sm ${!claimed && invite?.notDelivered ? "font-medium text-amber-800" : "text-slate-600"}`}>
        {msg(says)}
        {canEdit && !claimed && invite?.notDelivered && ` ${msg("officials.page.login.checkEmail")}`}
      </p>
      {canEdit && (
        <div className="mt-3 flex flex-wrap gap-2">
          {claimed ? (
            <button type="button" disabled={busy} onClick={unlink} className="btn btn-ghost min-h-11 text-red-600 hover:bg-red-50">
              {msg("claim.unlink")}
            </button>
          ) : (
            <>
              <button type="button" disabled={busy} onClick={() => setInviting(true)} className="btn btn-ghost min-h-11 text-purple-700">
                {msg(invite ? "officials.page.login.again" : "officials.invite")}
              </button>
              {invite && (
                <button type="button" disabled={busy} onClick={withdraw} className="btn btn-ghost min-h-11">
                  {msg("claim.revoke")}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {refusal && <div className="mt-2">{refusal}</div>}
      {inviting && <OfficialInviteDialog official={official} email={official.email} onClose={() => setInviting(false)} />}
    </Section>
  );
}
