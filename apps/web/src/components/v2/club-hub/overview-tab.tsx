"use client";
// Club page → Overview for an editor (W1 §5.2): profile edit, kit colours (flat colour record
// home_primary/home_secondary/away_primary/away_secondary), the crest, and a
// danger zone. A viewer reads `ClubFacts` instead. The kit stripe
// in the page header reads the same colours this tab edits.
import { useDirectoryHref } from "@/components/use-org-paths";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { useConfirm } from "@/components/ui/confirm-provider";
import { useMsg } from "@/components/i18n/dict-provider";
import { kitChipStyle } from "./kit-style";
import { PICTURE_TYPES, uploadPicture } from "./upload-picture";
import { useClubWrite } from "./use-club-write";

interface ClubFull {
  id: string;
  name: string;
  short_name: string | null;
  slug: string | null;
  logo_path: string | null;
  colors: Record<string, string> | null;
  external_ref: string | null;
  home_ground: string | null;
  website: string | null;
  notes: string | null;
}

const KIT_GROUPS = [
  {
    key: "home",
    slots: [
      { role: "primary", colorKey: "home_primary" },
      { role: "secondary", colorKey: "home_secondary" },
    ],
  },
  {
    key: "away",
    slots: [
      { role: "primary", colorKey: "away_primary" },
      { role: "secondary", colorKey: "away_secondary" },
    ],
  },
] as const;

export function OverviewTab({
  club,
  storageBase,
  viewerPlan,
}: {
  club: ClubFull;
  storageBase: string;
  viewerPlan: ViewerPlan;
}) {
  const directoryClubsHref = useDirectoryHref("clubs");
  const msg = useMsg();
  const router = useRouter();
  const confirmDialog = useConfirm();
  const profile = useClubWrite();
  // The delete's own failure, shown in the danger zone beside its button: the
  // tab's top banner is off-screen at every width from down there (320: over
  // 1100px above the fold), so a refusal read as nothing happening.
  const deletion = useClubWrite();
  const busy = profile.busy || deletion.busy;
  // The danger zone is the page's last card, so an organiser who scrolled to
  // it has the page at its bottom edge, and an outcome appended under the
  // button lands below the fold. Bring it into view — `nearest`, so nothing
  // moves when it is already on screen.
  const deleteOutcomeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (deletion.error || deletion.paywall) deleteOutcomeRef.current?.scrollIntoView({ block: "nearest" });
  }, [deletion.error, deletion.paywall]);
  const [form, setForm] = useState({
    name: club.name,
    short_name: club.short_name ?? "",
    slug: club.slug ?? "",
    home_ground: club.home_ground ?? "",
    website: club.website ?? "",
    notes: club.notes ?? "",
  });
  const [colors, setColors] = useState<Record<string, string>>(club.colors ?? {});

  /** A change to the club that stays on this page. */
  async function change(work: () => Promise<unknown>) {
    if (await profile.run(work)) router.refresh();
  }

  const savePatch = () =>
    change(() =>
      apiV1(`/api/v1/clubs/${club.id}`, {
        method: "PATCH",
        json: {
          name: form.name.trim(),
          short_name: form.short_name.trim() || null,
          slug: form.slug.trim() || null,
          home_ground: form.home_ground.trim() || null,
          website: form.website.trim() || null,
          notes: form.notes.trim() || null,
          colors: Object.keys(colors).length ? colors : null,
        },
      }),
    );

  return (
    <div className="space-y-5">
      {profile.paywall && <UpgradeGate feature={profile.paywall} viewerPlan={viewerPlan} />}
      {profile.error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
          {profile.error}
        </p>
      )}

      {/* Profile + kit colours */}
      <section className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
        <label className="label flex flex-col gap-1">
          {msg("clubs.form.name")}
          <input
            className="input min-h-11"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label className="label flex flex-col gap-1">
          {msg("clubs.form.short")}
          <input
            className="input min-h-11"
            value={form.short_name}
            onChange={(e) => setForm({ ...form, short_name: e.target.value })}
          />
        </label>
        <label className="label flex flex-col gap-1">
          {msg("clubs.overview.slug")}
          <input
            className="input min-h-11"
            value={form.slug}
            onChange={(e) => setForm({ ...form, slug: e.target.value })}
          />
        </label>
        <label className="label flex flex-col gap-1">
          {msg("clubs.overview.homeGround")}
          <input
            className="input min-h-11"
            value={form.home_ground}
            onChange={(e) => setForm({ ...form, home_ground: e.target.value })}
          />
        </label>
        <label className="label flex flex-col gap-1">
          {msg("clubs.overview.website")}
          <input
            className="input min-h-11"
            type="url"
            value={form.website}
            onChange={(e) => setForm({ ...form, website: e.target.value })}
          />
        </label>
        <label className="label flex flex-col gap-1 sm:col-span-2">
          {msg("clubs.overview.notes")}
          <textarea
            className="input min-h-11"
            rows={3}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </label>

        <div className="sm:col-span-2">
          <p className="label mb-2">{msg("clubs.overview.kitColours")}</p>
          <div className="flex flex-wrap gap-x-10 gap-y-4">
            {KIT_GROUPS.map((group) => (
              <fieldset key={group.key}>
                <legend className="text-xs font-medium text-slate-500">
                  {msg(`clubs.overview.kit.${group.key}`)}
                </legend>
                <div className="mt-1 flex items-end gap-3">
                  {group.slots.map((slot) => (
                    <label key={slot.colorKey} className="flex flex-col gap-1 text-xs text-slate-500">
                      {msg(`clubs.overview.${slot.role}`)}
                      <input
                        type="color"
                        value={colors[slot.colorKey] ?? "#0f172a"}
                        aria-label={msg(`clubs.overview.color.${slot.colorKey}`)}
                        onChange={(e) => setColors({ ...colors, [slot.colorKey]: e.target.value })}
                        className="h-11 w-14 cursor-pointer rounded border border-slate-200"
                      />
                    </label>
                  ))}
                  <span
                    aria-hidden
                    title={msg("clubs.overview.kitPreview")}
                    className="mb-0.5 h-3.5 w-3.5 rounded-sm ring-1 ring-slate-200"
                    style={kitChipStyle(colors[group.slots[0].colorKey], colors[group.slots[1].colorKey])}
                  />
                </div>
              </fieldset>
            ))}
          </div>
        </div>

        <div className="flex justify-end sm:col-span-2">
          <button
            type="button"
            className="btn btn-primary min-h-11"
            disabled={busy}
            onClick={() => void savePatch()}
          >
            {msg("clubs.overview.save")}
          </button>
        </div>
      </section>

      {/* Club crest — the identity every team without its own badge inherits. */}
      <CrestCard
        clubId={club.id}
        logoPath={club.logo_path}
        storageBase={storageBase}
        busy={busy}
        change={change}
      />

      {/* Danger zone */}
      <section className="card border-red-200 p-4">
        <h2 className="text-sm font-semibold text-red-700">{msg("clubs.overview.danger")}</h2>
        <p className="mb-3 text-xs text-slate-500">{msg("clubs.overview.deleteHint")}</p>
        <button
          type="button"
          className="btn btn-ghost min-h-11 w-full text-red-600 sm:w-auto"
          disabled={busy}
          onClick={async () => {
            const ok = await confirmDialog({
              title: msg("confirm.deleteClub.title"),
              body: msg("confirm.deleteClub.body", { name: club.name }),
              confirmLabel: msg("confirm.deleteClub.label"),
              tone: "danger",
              size: "touch",
            });
            if (!ok) return;
            const deleted = await deletion.run(() => apiV1(`/api/v1/clubs/${club.id}`, { method: "DELETE" }));
            // A refused delete stays here with its reason on screen; the
            // club still exists. `replace`, not `push`: Back must not
            // restore the deleted club's page from the router cache. And no
            // refresh first: this page would read a club that is gone.
            if (deleted) router.replace(directoryClubsHref);
          }}
        >
          {msg("clubs.delete")}
        </button>
        {/* The delete's own outcome, under the button that caused it. The
            scroll margin lands the card's own bottom edge on screen too, so
            the outcome never sits clipped against the edge of the screen. */}
        <div ref={deleteOutcomeRef} className="scroll-mb-6">
          {deletion.paywall && (
            <div className="mt-3">
              <UpgradeGate feature={deletion.paywall} viewerPlan={viewerPlan} />
            </div>
          )}
          {deletion.error && (
            <p role="alert" className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
              {deletion.error}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

// Single-file club crest control. Reuses the bulk-logo endpoint with an
// explicit one-file mapping pinned to this club — the `mapping` entry is the
// input the server honours over its own filename stem-matching, so the upload
// can never land on a sibling org club. Removal clears the pointer only
// (crest objects are content-hash shared).
function CrestCard({
  clubId,
  logoPath,
  storageBase,
  busy,
  change,
}: {
  clubId: string;
  logoPath: string | null;
  storageBase: string;
  busy: boolean;
  /** Sends a change; the tab shows a refusal. */
  change: (work: () => Promise<unknown>) => Promise<void>;
}) {
  const msg = useMsg();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function upload(file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.append("files", file);
    form.append("mapping", JSON.stringify({ [file.name]: clubId }));
    form.append("assign_remaining", "false");
    setUploading(true);
    await change(() => uploadPicture("/api/v1/clubs/logos", form, msg));
    setUploading(false);
  }
  const remove = () => change(() => apiV1(`/api/v1/clubs/${clubId}`, { method: "PATCH", json: { logo_path: null } }));

  return (
    <section className="card space-y-3 p-4" aria-label={msg("clubs.crest.title")}>
      <h2 className="text-sm font-semibold text-slate-900">{msg("clubs.crest.title")}</h2>
      <div className="flex flex-wrap items-center gap-4">
        {/* The tile itself is the primary upload target — click to pick a file. */}
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          aria-label={logoPath ? msg("clubs.crest.replace") : msg("clubs.crest.upload")}
          className="group relative rounded-lg focus-visible:ring-2 focus-visible:ring-purple-400 disabled:cursor-default"
        >
          {logoPath ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`${storageBase}/${logoPath}`}
              alt={msg("clubs.crest.title")}
              className="h-16 w-16 rounded-lg border border-slate-200 object-contain"
            />
          ) : (
            <span className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-slate-300 text-slate-400 group-hover:border-purple-400 group-hover:text-purple-500">
              <span aria-hidden className="text-lg leading-none">+</span>
              <span className="text-[9px] uppercase tracking-wide">{msg("clubs.crest.emptyTile")}</span>
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-sm text-slate-500">{msg("clubs.crest.hint")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn btn-primary min-h-[44px] text-sm"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {uploading
                ? msg("clubs.team.uploading")
                : logoPath
                  ? msg("clubs.crest.replace")
                  : msg("clubs.crest.upload")}
            </button>
            <input
              ref={inputRef}
              type="file"
              accept={PICTURE_TYPES}
              className="hidden"
              onChange={(e) => {
                void upload(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {logoPath && (
              <button
                type="button"
                className="btn min-h-[44px] text-sm"
                disabled={busy}
                onClick={() => void remove()}
              >
                {msg("clubs.crest.remove")}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
