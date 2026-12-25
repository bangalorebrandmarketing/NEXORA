import { describe, expect, it } from "vitest";
import { metaVerificationResponse, signMetaBody, verifyMetaSignature } from "@/server/integrations/signature";
import { extractLeadgenNotices, graphLeadFetcher } from "@/server/integrations/meta";

describe("Meta signature", () => {
  const body = '{"object":"page","entry":[]}';
  it("accepts the exact body signed with the app secret", () => {
    expect(verifyMetaSignature(body, signMetaBody(body, "s3cret"), "s3cret")).toBe(true);
  });
  it("rejects a tampered body, wrong secret, missing header or missing secret", () => {
    const sig = signMetaBody(body, "s3cret");
    expect(verifyMetaSignature(body + " ", sig, "s3cret")).toBe(false);
    expect(verifyMetaSignature(body, sig, "other")).toBe(false);
    expect(verifyMetaSignature(body, null, "s3cret")).toBe(false);
    expect(verifyMetaSignature(body, sig, undefined)).toBe(false);
  });
  it("echoes the challenge only for the right verify token", () => {
    const p = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "tok", "hub.challenge": "1158201444" });
    expect(metaVerificationResponse(p, "tok")).toBe("1158201444");
    expect(metaVerificationResponse(p, "nope")).toBeNull();
    expect(metaVerificationResponse(p, undefined)).toBeNull();
  });
});

describe("Meta payload", () => {
  it("ignores non-page objects and non-leadgen fields", () => {
    expect(extractLeadgenNotices({ object: "user", entry: [] })).toEqual([]);
    expect(extractLeadgenNotices({ object: "page", entry: [{ changes: [{ field: "feed", value: {} }] }] })).toEqual([]);
  });
  it("reads numeric ids as strings", () => {
    const n = extractLeadgenNotices({ object: "page", entry: [{ changes: [{ field: "leadgen", value: { leadgen_id: 123, form_id: 9 } }] }] });
    expect(n[0]).toMatchObject({ leadgen_id: "123", form_id: "9" });
  });
  it("Graph fetcher sends the token as a header, never in the URL, and refuses non-numeric ids", async () => {
    let seen: { url: string; auth: string | null } | null = null;
    const fake = (async (url: URL, init: RequestInit) => {
      seen = { url: String(url), auth: new Headers(init.headers).get("authorization") };
      return new Response(JSON.stringify({ id: "1" }), { status: 200 });
    }) as unknown as typeof fetch;
    const f = graphLeadFetcher({ accessToken: "TKN", version: "v27.0", fetchImpl: fake });
    await f("123");
    expect(seen!.url).toContain("https://graph.facebook.com/v27.0/123?fields=");
    expect(seen!.url).not.toContain("TKN");
    expect(seen!.auth).toBe("Bearer TKN");
    await expect(f("../me")).rejects.toThrow();
  });
});
