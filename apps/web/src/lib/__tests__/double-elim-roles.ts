// W6 app PR A Task 8: the RB6-P2 role of a double elimination's line, read from the stored `ext_key` ALONE (`wb-r{r}-i{i}`, `lb-r{r}-i{i}`,
// `gf`, `gf-reset`) - never from `round_no`, `seq_in_round` or `doubleElimRoleKey`, so a test that compares against it can fail when the
// key function is wrong. Shared by the pure role-key test and the Rebuild test.
export interface RoleInput {
  pool_id: string | null;
  ext_key: string | null;
}

/** `<pool>:<WB|LB>:<rounds before the lane's own final>:<game, 1-based>`; `<pool>:gf`; `<pool>:gf-reset`. Keyed by ext_key. */
export function expectedDeRoles(rows: readonly RoleInput[]): Map<string, string> {
  const parse = (k: string) => /^(wb|lb)-r(\d+)-i(\d+)$/.exec(k);
  const finalR = { wb: -1, lb: -1 };
  for (const r of rows) {
    const m = parse(r.ext_key!);
    if (m) finalR[m[1] as "wb" | "lb"] = Math.max(finalR[m[1] as "wb" | "lb"], Number(m[2]));
  }
  return new Map(
    rows.map((r) => {
      const pool = r.pool_id ?? "";
      const m = parse(r.ext_key!);
      if (m) return [r.ext_key!, `${pool}:${m[1]!.toUpperCase()}:${finalR[m[1] as "wb" | "lb"] - Number(m[2])}:${Number(m[3]) + 1}`] as const;
      if (r.ext_key === "gf" || r.ext_key === "gf-reset") return [r.ext_key, `${pool}:${r.ext_key}`] as const;
      throw new Error(`test premise: unexpected ext_key ${String(r.ext_key)}`);
    }),
  );
}
