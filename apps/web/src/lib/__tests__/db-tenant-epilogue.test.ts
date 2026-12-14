// `withTenant`'s `tenantEpilogue` (lib/db.ts; P1 group 2): writes that must run LAST - after a `privilegedEpilogue` has written
// its sealed rows - and still under the tenant's row security. The create-division request writes its stages there, because the
// stage checks read the Online Chess package row the privileged epilogue has just written.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, withTenant, type Tx } from "@/lib/db";

const HAS_DB = !!process.env.DATABASE_URL;

const roleOf = async (tx: Tx): Promise<string> => (await tx<{ role: string }[]>`select current_user as role`)[0]!.role;

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

describe.skipIf(!HAS_DB)("withTenant's tenantEpilogue", () => {
  it("runs as app_user after privilegedEpilogue ran as the pool role, with fn's result", async () => {
    const [{ role: pool }] = await sql<{ role: string }[]>`select current_user as role`;
    expect(pool, "premise: the pool is not app_user, or the two roles could not be told apart").not.toBe("app_user");
    const seen: string[] = [];

    await withTenant(
      randomUUID(),
      async (tx) => {
        seen.push(`fn:${await roleOf(tx)}`);
        return "row";
      },
      {
        privilegedEpilogue: async (tx, result) => {
          seen.push(`privileged:${await roleOf(tx)}:${result}`);
        },
        tenantEpilogue: async (tx, result) => {
          seen.push(`tenant:${await roleOf(tx)}:${result}`);
        },
      },
    );

    expect(seen).toEqual(["fn:app_user", `privileged:${pool}:row`, "tenant:app_user:row"]);
  });
});
