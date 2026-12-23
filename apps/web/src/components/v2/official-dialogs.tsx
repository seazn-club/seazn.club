"use client";

// What an editor can do with one official, from their row in the Directory's list and from their own page: their roles, their invite, their
// marks, and deleting them. One copy, so that both ask the same thing and say the same when it is refused.
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useMsg } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { MarksSummaryBlock } from "@/components/officials/marks-summary-block";
import { useConfirm } from "@/components/ui/confirm-provider";
import { UpgradeGate } from "@/components/upgrade-gate";
import { OfficialInviteForm, RoleChipPicker, type InviteState } from "@/components/v2/officials-shared";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { ALL_OFFICIAL_ROLES } from "@/lib/official-roles";
import type { ViewerPlan } from "@/lib/viewer-plan";

/** The writes, one at a time, and why the last one was refused. `onStart`: whatever the screen still says about the one before goes. */
export function useOfficialWrites(viewerPlan: ViewerPlan, onStart?: () => void) {
  const msg = useMsg();
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState<string | null>(null);

  const clear = () => {
    setError(null);
    setPaywall(null);
  };

  /** True when it worked. Then the screen is read again, or `leave` goes to another one, and nothing here can be pressed on the way. A plan
   *  limit shows the way to a bigger plan, any other refusal the server's own words. */
  async function write(work: () => Promise<unknown>, leave?: () => void): Promise<boolean> {
    setBusy(true);
    clear();
    onStart?.();
    try {
      await work();
    } catch (err) {
      if (err instanceof ApiV1Error && err.code === "PAYMENT_REQUIRED") setPaywall(String(err.extra.feature_key ?? ""));
      else setError(err instanceof Error ? err.message : msg("officials.failed"));
      setBusy(false);
      return false;
    }
    if (leave) leave();
    else {
      router.refresh();
      setBusy(false);
    }
    return true;
  }

  const saveRoles = (id: string, role_keys: string[]) =>
    write(() => apiV1(`/api/v1/officials/${id}`, { method: "PATCH", json: { role_keys } }));

  /** Asks first. `leave`: where to go from a screen that is only about them. */
  async function remove(official: { id: string; display_name: string }, leave?: () => void) {
    const sure = await confirm({
      title: msg("officials.deleteTitle", { name: official.display_name }),
      body: msg("officials.deleteBody"),
      confirmLabel: msg("officials.deleteLabel"),
      cancelLabel: msg("officials.cancel"),
      tone: "danger",
      size: "touch",
    });
    if (sure) await write(() => apiV1(`/api/v1/officials/${official.id}`, { method: "DELETE" }), leave);
  }

  // Where it is read: in the dialog that asked, or on the screen behind it.
  const refusal: ReactNode = (paywall || error) && (
    <div role="alert">
      {paywall ? (
        <UpgradeGate feature={paywall} viewerPlan={viewerPlan} />
      ) : (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 [overflow-wrap:anywhere]">{error}</p>
      )}
    </div>
  );
  return { busy, refusal, clear, write, saveRoles, remove };
}

interface Asked {
  official: { id: string; display_name: string };
  onClose: () => void;
}

export function OfficialInviteDialog({
  official,
  email,
  onClose,
  invitedFocusId,
}: Asked & {
  email: string | null;
  /** Where the focus goes at close once they are invited, for a screen whose own Invite button is gone by then. */
  invitedFocusId?: string;
}) {
  const msg = useMsg();
  const [invite, setInvite] = useState<InviteState>("asking");
  const close = () => {
    if (invite !== "sending") onClose();
  };
  return (
    <Modal
      title={msg("officials.list.invite.title", { name: official.display_name })}
      closeLabel={msg("sheets.close")}
      closeSize="lg"
      onClose={close}
      returnFocusId={invite === "sent" ? invitedFocusId : undefined}
    >
      <div data-testid="official-invite">
        <OfficialInviteForm officialId={official.id} initialEmail={email} onClose={close} onState={setInvite} />
      </div>
    </Modal>
  );
}

export function OfficialMarksDialog({ official, viewerPlan, onClose }: Asked & { viewerPlan: ViewerPlan }) {
  const msg = useMsg();
  return (
    <Modal title={msg("officials.list.marks.title", { name: official.display_name })} closeLabel={msg("sheets.close")} closeSize="lg" onClose={onClose}>
      <div data-testid="official-marks">
        <MarksSummaryBlock officialId={official.id} viewerPlan={viewerPlan} />
      </div>
    </Modal>
  );
}

export function OfficialRolesDialog({
  official,
  roles: had,
  busy,
  refusal,
  rolesMultiAllowed,
  viewerPlan,
  onSave,
  onClose,
}: Asked & {
  /** The ones they have now. */
  roles: string[];
  busy: boolean;
  refusal: ReactNode;
  rolesMultiAllowed: boolean;
  viewerPlan: ViewerPlan;
  onSave: (roles: string[]) => Promise<void>;
}) {
  const msg = useMsg();
  const [roles, setRoles] = useState(had);
  return (
    <Modal
      title={msg("officials.list.roles.title", { name: official.display_name })}
      closeLabel={msg("sheets.close")}
      closeSize="lg"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={onClose}>
            {msg("officials.cancel")}
          </button>
          <button type="button" className="btn btn-primary min-h-11" disabled={busy || roles.length === 0} onClick={() => onSave(roles)}>
            {msg("officials.saveRoles")}
          </button>
        </>
      }
    >
      <div className="space-y-3" data-testid="official-roles">
        <RoleChipPicker value={roles} onChange={setRoles} suggestions={ALL_OFFICIAL_ROLES} multiAllowed={rolesMultiAllowed} viewerPlan={viewerPlan} />
        {refusal}
      </div>
    </Modal>
  );
}
