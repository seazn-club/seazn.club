"use client";

// What an organiser does to the ticked officials of the Directory's list: set their roles, or invite them. The ticks belong to the list; this
// draws the bar and its two dialogs, and stays mounted without any tick, because the officials just invited can leave the list (it may be
// showing only those not invited) while the organiser still reads who was skipped.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { UpgradeGate } from "@/components/upgrade-gate";
import { RoleChips } from "@/components/v2/officials-shared";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { OFFICIALS_INVITE_MAX } from "@/lib/official-roles";
import type { ViewerPlan } from "@/lib/viewer-plan";
import type { OfficialsInvited } from "@/server/api-v1/schemas";

type Named = { id: string; name: string };
type Mode = "add" | "replace";

/** Who was not invited, in the order the dialog tells it: what the organiser can put right comes first. */
const NOT_INVITED = ["failed", "no_email", "pending", "linked"] as const;

export function OfficialsBulkActions({
  orgId,
  view,
  ticked,
  roles,
  rolesMultiAllowed,
  viewerPlan,
  onClear,
}: {
  orgId: string;
  /** The address of the list on screen: its search, filters and page. What was just done is said until this changes. */
  view: string;
  ticked: Named[];
  /** The role keys that can be given. */
  roles: string[];
  /** Whether one official may have several roles here. */
  rolesMultiAllowed: boolean;
  viewerPlan: ViewerPlan;
  onClear: () => void;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const [busy, setBusy] = useState<"roles" | "invite" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const [setting, setSetting] = useState(false);
  const [mode, setMode] = useState<Mode>("add");
  const [chosen, setChosen] = useState<string[]>([]);
  const [invited, setInvited] = useState<{ sent: number; left: Record<(typeof NOT_INVITED)[number], string[]> } | null>(null);

  const [saidIn, setSaidIn] = useState(view);
  if (saidIn !== view) {
    setSaidIn(view);
    setSaved(null);
    setError(null);
    setPaywall(null);
  }

  // Adding is what makes a second role, so without that there is only replacing.
  const modes: Mode[] = rolesMultiAllowed ? ["add", "replace"] : ["replace"];
  const count = (key: string, n: number) => plural(key, n, { count: n.toLocaleString(locale) });

  async function write(which: "roles" | "invite", work: () => Promise<void>) {
    setBusy(which);
    setError(null);
    setPaywall(null);
    setSaved(null);
    try {
      await work();
      router.refresh();
    } catch (err) {
      if (err instanceof ApiV1Error && err.code === "PAYMENT_REQUIRED") setPaywall(String(err.extra.feature_key ?? ""));
      else setError(err instanceof Error ? err.message : msg("officials.failed"));
    } finally {
      setBusy(null);
    }
  }

  function openRoles() {
    setError(null);
    setPaywall(null);
    setSaved(null);
    setMode(modes[0]!);
    setChosen([]);
    setSetting(true);
  }

  /** Not while they are being saved: a refusal is read in the dialog. */
  const closeRoles = () => {
    if (busy === null) setSetting(false);
  };

  const toggle = (role: string) =>
    setChosen(chosen.includes(role) ? chosen.filter((r) => r !== role) : rolesMultiAllowed ? [...chosen, role] : [role]);

  const saveRoles = () =>
    write("roles", async () => {
      const { updated } = await apiV1<{ updated: number }>(`/api/v1/orgs/${orgId}/officials/roles`, {
        method: "POST",
        json: { official_ids: ticked.map((o) => o.id), role_keys: chosen, mode },
      });
      setSetting(false);
      setSaved(updated);
    });

  const invite = () =>
    write("invite", async () => {
      const res = await apiV1<OfficialsInvited>(`/api/v1/orgs/${orgId}/officials/invites`, {
        method: "POST",
        json: { official_ids: ticked.map((o) => o.id) },
      });
      // Kept by name: the officials may be on another page of the list, or off it, by the time this is read.
      const named = (ids: string[]) => ticked.filter((o) => ids.includes(o.id)).map((o) => o.name);
      const skipped = (reason: string) => named(res.skipped.filter((s) => s.reason === reason).map((s) => s.id));
      setInvited({
        sent: res.sent.length,
        left: { failed: named(res.failed), no_email: skipped("no_email"), pending: skipped("pending"), linked: skipped("linked") },
      });
    });

  const tooMany = ticked.length > OFFICIALS_INVITE_MAX;
  const refusal = (paywall || error) && (
    <div role="alert" className="min-w-0">
      {paywall ? <UpgradeGate feature={paywall} compact viewerPlan={viewerPlan} /> : <p className="text-sm text-red-700 [overflow-wrap:anywhere]">{error}</p>}
    </div>
  );
  return (
    <>
      {(ticked.length > 0 || saved !== null) && (
        // On a phone it is ordered after the list: stuck to the bottom of the window while the list goes on, below its last row at the end.
        <div
          role="region"
          aria-label={msg("officials.bulk.aria")}
          data-testid="officials-bulk"
          className="sticky z-20 space-y-2 border-purple-200 px-4 py-2 max-md:bottom-0 max-md:order-last max-md:-mx-4 max-md:border-t max-md:bg-white max-md:pb-[max(0.5rem,env(safe-area-inset-bottom))] max-md:shadow-[0_-4px_12px_rgba(76,29,149,0.08)] md:top-[calc(var(--app-header-h)+0.5rem)] md:rounded-xl md:border md:bg-purple-50"
        >
          {!setting && refusal}
          {saved !== null && (
            <p role="status" className="text-sm text-emerald-800">
              {count("officials.bulk.roles.done", saved)}
            </p>
          )}
          {ticked.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p role="status" className="text-sm font-medium tabular-nums text-slate-800">
                {count("officials.bulk.ticked", ticked.length)}
              </p>
              <button type="button" className="min-h-11 text-sm text-purple-700 underline underline-offset-2" disabled={busy !== null} onClick={onClear}>
                {msg("officials.bulk.clear")}
              </button>
              <div className="flex gap-2 max-sm:w-full sm:ml-auto">
                <button type="button" className="btn btn-ghost min-h-11 max-sm:flex-1" disabled={busy !== null} onClick={openRoles}>
                  {msg("officials.bulk.roles")}
                </button>
                <button
                  type="button"
                  className="btn btn-primary min-h-11 max-sm:flex-1"
                  disabled={busy !== null || tooMany}
                  aria-describedby={tooMany ? "officials-invite-max" : undefined}
                  onClick={invite}
                >
                  {busy === "invite" ? msg("officials.bulk.invite.sending") : msg("officials.bulk.invite", { count: ticked.length.toLocaleString(locale) })}
                </button>
              </div>
              {tooMany && (
                <p id="officials-invite-max" className="w-full text-xs text-slate-600 sm:text-right">
                  {msg("officials.bulk.invite.max", { max: OFFICIALS_INVITE_MAX })}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {setting && (
        <Modal
          title={count("officials.bulk.roles.title", ticked.length)}
          closeLabel={msg("sheets.close")}
          closeSize="lg"
          onClose={closeRoles}
          footer={
            <>
              <button type="button" className="btn btn-ghost min-h-11" disabled={busy !== null} onClick={closeRoles}>
                {msg("officials.cancel")}
              </button>
              <button type="button" className="btn btn-primary min-h-11" disabled={busy !== null || chosen.length === 0} onClick={saveRoles}>
                {msg(`officials.bulk.roles.${mode}.save`)}
              </button>
            </>
          }
        >
          <div className="space-y-4" data-testid="officials-set-roles">
            <fieldset className="space-y-1">
              <legend className="sr-only">{msg("officials.bulk.roles.mode")}</legend>
              {modes.map((m) => (
                <label key={m} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2.5 hover:bg-purple-50">
                  <input
                    type="radio"
                    name="officials-roles-mode"
                    value={m}
                    checked={mode === m}
                    onChange={() => setMode(m)}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-purple-600"
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-slate-800">{msg(`officials.bulk.roles.${m}`)}</span>
                    <span className="block text-slate-600">{msg(`officials.bulk.roles.${m}.hint`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <RoleChips roles={roles} value={chosen} onToggle={toggle} />
            {refusal}
          </div>
        </Modal>
      )}

      {invited && (
        <Modal
          title={msg("officials.bulk.invited.title")}
          closeLabel={msg("sheets.close")}
          closeSize="lg"
          onClose={() => setInvited(null)}
          footer={
            <button type="button" className="btn btn-primary min-h-11" onClick={() => setInvited(null)}>
              {msg("officials.done")}
            </button>
          }
        >
          <div className="space-y-4" data-testid="officials-invited">
            <p className="text-slate-800">
              {invited.sent === 0 ? msg("officials.bulk.invited.nobody") : count("officials.bulk.invited.sent", invited.sent)}
            </p>
            {NOT_INVITED.filter((why) => invited.left[why].length > 0).map((why) => (
              <section key={why}>
                <h4 className="font-medium text-slate-800">{msg(`officials.bulk.invited.${why}`)}</h4>
                <p className="[overflow-wrap:anywhere]">{invited.left[why].join(", ")}</p>
                {why !== "linked" && <p className="mt-0.5 text-xs">{msg(`officials.bulk.invited.${why}.hint`)}</p>}
              </section>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
