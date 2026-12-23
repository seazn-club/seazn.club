import { sql } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { handler } from "@/lib/http";
import { NextResponse } from "next/server";

/** GDPR data export — returns all data associated with the authenticated user. */
export async function GET() {
  return handler(async () => {
    const user = await requireUser();

    const [profile] = await sql<{
      id: string; display_name: string; email: string; avatar_url: string | null; created_at: string;
    }[]>`
      select id, display_name, email, avatar_url, created_at
      from users where id = ${user.id}`;

    const orgs = await sql<{ id: string; name: string; slug: string; role: string; joined_at: string }[]>`
      select o.id, o.name, o.slug, m.role, m.created_at as joined_at
      from org_members m join organizations o on o.id = m.org_id
      where m.user_id = ${user.id}`;

    // v1 `tournaments` died at the PROMPT-15 cutover; competitions carry the
    // created_by association now.
    const competitions = await sql<{ id: string; name: string; created_at: string }[]>`
      select id, name, created_at from competitions
      where created_by = ${user.id} order by created_at desc`;

    // The public profile, on or off: the address and the name are the person's own.
    const [playerProfile] = await sql<{ address: string; name: string; is_on: boolean; created_at: string; updated_at: string }[]>`
      select '/p/' || slug as address, name, is_on, created_at, updated_at
      from player_share_profiles where user_id = ${user.id}`;

    // The records clubs keep of them as a person, with the date of birth on each: theirs, or the one they gave.
    const playerRecords = await sql<{ club: string; name: string; date_of_birth: string | null }[]>`
      select o.name as club, p.full_name as name, p.dob::text as date_of_birth
      from persons p join organizations o on o.id = p.org_id
      where p.user_id = ${user.id} and p.merged_into is null
      order by o.name, p.full_name, p.id`;

    const export_data = {
      exported_at: new Date().toISOString(),
      profile,
      organizations: orgs,
      competitions_created: competitions,
      public_player_profile: playerProfile ?? null,
      player_records: playerRecords,
    };

    return new NextResponse(JSON.stringify(export_data, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="seazn-data-export-${user.id}.json"`,
      },
    });
  });
}
