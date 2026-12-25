import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

/** Normalise a phone number to E.164, or null when it cannot be parsed as valid. */
export function normalizePhone(raw: string | null | undefined, defaultCountry: CountryCode = "IN"): string | null {
  if (!raw) return null;
  const cleaned = String(raw).trim();
  if (!cleaned) return null;
  const parsed = parsePhoneNumberFromString(cleaned, defaultCountry);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

/** tel: link for the device dialler. */
export function telHref(e164OrRaw: string) {
  return `tel:${e164OrRaw.replace(/[^\d+]/g, "")}`;
}
