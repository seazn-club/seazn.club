"use client";

// What an editor can change about a team beside its squad: the badge it wears and the club it belongs to. A viewer is not given it.
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { UpgradeGate } from "@/components/upgrade-gate";
import { useConfirm } from "@/components/ui/confirm-provider";
import { useMsg } from "@/components/i18n/dict-provider";
import { PICTURE_TYPES, uploadPicture } from "@/components/v2/club-hub/upload-picture";
import { useClubWrite } from "@/components/v2/club-hub/use-club-write";
import { apiV1 } from "@/lib/client-v1";
import type { ViewerPlan } from "@/lib/viewer-plan";

const LINK_BUTTON = "inline-flex min-h-11 items-center text-sm font-medium text-purple-700 hover:underline disabled:opacity-50";

export function TeamSettings({
  team,
  clubs,
  viewerPlan,
}: {
  team: {
    id: string;
    name: string;
    /** Its own badge, not the club's that it wears without one. */
    logo_path: string | null;
    club: { id: string; name: string; logo_path: string | null } | null;
  };
  /** Every club of the organisation. */
  clubs: { id: string; name: string }[];
  viewerPlan: ViewerPlan;
}) {
  const msg = useMsg();
  const router = useRouter();
  const confirmDialog = useConfirm();
  const { busy, error, paywall, run } = useClubWrite();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const belongsTo = team.club?.id ?? "";
  const [clubId, setClubId] = useState(belongsTo);
  const crestToWear = Boolean(team.club?.logo_path);

  async function write(work: () => Promise<unknown>) {
    if (await run(work)) router.refresh();
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    setUploading(true);
    await write(() => uploadPicture(`/api/v1/teams/${team.id}/logo`, form, msg));
    setUploading(false);
  }

  async function changeClub() {
    if (clubId === "") {
      const ok = await confirmDialog({
        title: msg("clubs.team.detach"),
        body: msg("clubs.team.detachConfirm", { name: team.name }),
        confirmLabel: msg("clubs.team.detach"),
        tone: "danger",
        size: "touch",
      });
      if (!ok) return;
    }
    await write(() => apiV1(`/api/v1/teams/${team.id}`, { method: "PATCH", json: { club_id: clubId || null } }));
  }

  return (
    <section className="card mb-6 space-y-3 p-4 sm:p-5">
      {paywall && <UpgradeGate feature={paywall} viewerPlan={viewerPlan} />}
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-5">
        <button type="button" disabled={busy} onClick={() => fileInput.current?.click()} className={LINK_BUTTON}>
          {uploading
            ? msg("clubs.team.uploading")
            : team.logo_path
              ? msg("clubs.team.changeBadge")
              : msg(crestToWear ? "clubs.team.overrideBadge" : "clubs.team.uploadBadge")}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={PICTURE_TYPES}
          className="hidden"
          onChange={(e) => {
            void upload(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {team.logo_path && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void write(() => apiV1(`/api/v1/teams/${team.id}/logo`, { method: "DELETE" }))}
            className={LINK_BUTTON}
          >
            {msg(crestToWear ? "clubs.team.useClubCrest" : "clubs.team.removeBadge")}
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
        <label className="label mb-0 min-w-0 flex-1 basis-56 sm:max-w-sm">
          {msg("clubs.team.club")}
          <select className="select mt-1 min-h-11" value={clubId} disabled={busy} onChange={(e) => setClubId(e.target.value)}>
            <option value="">{msg("clubs.team.noClub")}</option>
            {clubs.map((club) => (
              <option key={club.id} value={club.id}>
                {club.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-ghost min-h-11" disabled={busy || clubId === belongsTo} onClick={() => void changeClub()}>
          {msg("clubs.team.changeClub")}
        </button>
      </div>
    </section>
  );
}
