import { z } from "zod";

export type ErrorCode =
  | "unauthenticated" | "forbidden" | "validation" | "not_found"
  | "conflict" | "rule_violation" | "unavailable" | "internal";

export interface ActionError {
  code: ErrorCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
}
export type ActionResult<T> =
  | { ok: true; data: T; requestId: string }
  | { ok: false; error: ActionError; requestId: string };

export class AppError extends Error {
  constructor(public code: ErrorCode, message: string, public fieldErrors?: Record<string, string[]>) {
    super(message);
  }
}

/** Map Postgres / PostgREST errors to the app's error envelope. */
export function fromDbError(err: { code?: string; message: string; details?: string | null }): AppError {
  switch (err.code) {
    case "42501":
      return new AppError("forbidden", "You do not have permission to do this.");
    case "23505":
      return new AppError("conflict", "This record already exists.");
    case "23514":
    case "22023":
      return new AppError("rule_violation", cleanDbMessage(err.message));
    case "P0002":
    case "PGRST116":
      return new AppError("not_found", "Record not found.");
    case "23503":
      return new AppError("validation", "A linked record does not exist.");
    default:
      return new AppError("internal", "Something went wrong while saving. Nothing was changed.");
  }
}

function cleanDbMessage(msg: string) {
  // Check-constraint violations name the constraint; turn those into plain words.
  const m = msg.match(/violates check constraint "([^"]+)"/);
  if (m) return CONSTRAINT_MESSAGES[m[1]] ?? "The record breaks a business rule.";
  return msg.charAt(0).toUpperCase() + msg.slice(1);
}

const CONSTRAINT_MESSAGES: Record<string, string> = {
  connected_needs_notes: "Add call notes for a connected, interested or not-interested call.",
  retry_needs_date_and_note: "No answer, busy or switched off needs a retry date and a note.",
  callback_needs_date: "A call-back request needs a follow-up date and time.",
  approval_meets_all_criteria: "Every qualification criterion must be met to approve.",
  reason_for_negative: "Give a reason for this decision.",
  lead_has_contact: "Add at least a name, company, phone or email.",
  lost_needs_reason: "A lost lead needs a reason.",
  converted_needs_client: "A converted lead must be linked to a client.",
};

export function zodFieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}
