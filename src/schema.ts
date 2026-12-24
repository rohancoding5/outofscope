import { z } from "zod";

export const ReviewSchema = z.object({
  hunks: z.array(
    z.object({
      id: z.number(),
      verdict: z.enum(["belongs", "not_needed", "unsure"]),
      reason: z.string(),
    }),
  ),
  claims: z.array(
    z.object({
      index: z.number(),
      verdict: z.enum(["true", "false", "unsure"]),
      reason: z.string(),
    }),
  ),
});
