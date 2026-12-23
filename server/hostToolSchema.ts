// HostToolParam → zod, shared by every MCP surface (claude's in-process server,
// the external MCP server) — harness-agnostic, so it lives outside adapters/.
import { z } from "zod";
import type { HostToolParam } from "./adapters/types.js";

export function zodParam(p: HostToolParam): z.ZodType {
  let t: z.ZodType =
    p.type === "number"
      ? z.number()
      : p.type === "boolean"
        ? z.boolean()
        : p.type === "object" && p.values
          ? z.record(z.string(), zodParam({ ...p.values, optional: false }))
          : p.type === "object"
          ? // Strict: an unknown key should fail loudly, not be silently stripped.
            z.strictObject(
              Object.fromEntries(
                Object.entries(p.properties ?? {}).map(([k, q]) => [k, zodParam(q)]),
              ),
            )
          : p.enum?.length
            ? z.enum(p.enum as [string, ...string[]])
            : z.string();
  t = t.describe(p.description);
  return p.optional ? t.optional() : t;
}
