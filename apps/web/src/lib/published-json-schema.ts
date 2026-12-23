// The JSON Schema we publish from a zod schema, in the shape zod 4.4 wrote it.
//
// zod 4.6 shortens a union of bare types, so a nullable string comes out as `type: ["string", "null"]` and no longer as
// `anyOf: [{"type": "string"}, {"type": "null"}]`. The two mean the same, but the second is what our published files
// say: the capture and relay contracts are checksummed and vendored by other repos byte for byte, and API clients
// generate code from openapi/v1.json. zod leaves a union alone when a branch carries anything beside its type, and drops
// an undefined value when it writes the schema out, so an undefined `$comment` on a branch keeps the long form.
//
// Pure zod, relative-import-safe: scripts/openapi-gen.ts and the contract generators load this bare.
import { z } from "zod";

/** `z.toJSONSchema`, with every union left as `anyOf`. */
export function publishedJsonSchema(schema: z.ZodType, params: Omit<z.core.ToJSONSchemaParams, "override"> = {}): z.core.JSONSchema.BaseSchema {
  return z.toJSONSchema(schema, {
    ...params,
    override: ({ jsonSchema }) => {
      for (const branch of jsonSchema.anyOf ?? []) {
        if (typeof branch === "object" && !("$comment" in branch)) branch.$comment = undefined;
      }
    },
  });
}

/** One branch of a union in a vendored contract's twin, marked so the union keeps its `anyOf`. The contract parity tests
 *  read the twin through zod's own `toJSONSchema`, so there the twin itself carries the mark. One branch is enough. */
export function keepAnyOf<T extends z.ZodType>(branch: T): T {
  return branch.meta({ $comment: undefined });
}

/** `inner.nullable()` for a field of a vendored contract: see `keepAnyOf`. */
export function nullableAsAnyOf<T extends z.ZodType>(inner: T): z.ZodNullable<T> {
  return z.nullable(keepAnyOf(inner));
}
