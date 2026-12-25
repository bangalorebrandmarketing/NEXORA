import "server-only";
import { z } from "zod";
import { getCtx } from "@/server/auth/session";
import type { Ctx } from "@/server/context";
import { AppError, zodFieldErrors, type ActionResult } from "@/lib/result";

/**
 * Wrap a service call as a server action: authenticate, validate input with
 * Zod, run, and return the consistent { ok, data | error, requestId } envelope.
 */
export async function runAction<S extends z.ZodType, T>(
  schema: S,
  input: unknown,
  fn: (ctx: Ctx, data: z.infer<S>) => Promise<T>,
): Promise<ActionResult<T>> {
  const ctx = await getCtx();
  const requestId = ctx?.requestId ?? crypto.randomUUID();
  if (!ctx) return { ok: false, requestId, error: { code: "unauthenticated", message: "Please sign in again." } };
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      requestId,
      error: { code: "validation", message: "Please fix the highlighted fields.", fieldErrors: zodFieldErrors(parsed.error) },
    };
  }
  try {
    return { ok: true, requestId, data: await fn(ctx, parsed.data) };
  } catch (e) {
    if (e instanceof AppError) {
      return { ok: false, requestId, error: { code: e.code, message: e.message, fieldErrors: e.fieldErrors } };
    }
    console.error(JSON.stringify({ level: "error", requestId, msg: (e as Error).message }));
    return { ok: false, requestId, error: { code: "internal", message: "Something went wrong. Nothing was changed." } };
  }
}
