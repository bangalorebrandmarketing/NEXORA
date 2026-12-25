import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { envProblems } from "@/lib/server-env";

describe("envProblems", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("names invalid settings without their values", () => {
    vi.stubEnv("CRON_SECRET", "short-secret-value");
    vi.stubEnv("APP_BASE_URL", "nexora.example");
    const p = envProblems();
    expect(p.map((x) => x.key).sort()).toEqual(["APP_BASE_URL", "CRON_SECRET"]);
    expect(JSON.stringify(p)).not.toContain("short-secret-value");
  });
  it("is empty when settings are valid or blank", () => {
    vi.stubEnv("CRON_SECRET", "");
    vi.stubEnv("APP_BASE_URL", "https://nexora.example");
    expect(envProblems()).toEqual([]);
  });
});

describe("serverEnv tolerance", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("treats an invalid optional setting as unset instead of throwing", async () => {
    const mod = await import("@/lib/server-env");
    vi.stubEnv("CRON_SECRET", "too-short");
    vi.stubEnv("APP_ENV", "production");
    mod.resetServerEnvCache();
    const env = mod.serverEnv();
    expect(env.CRON_SECRET).toBeUndefined();
    expect(env.APP_ENV).toBe("production");
    mod.resetServerEnvCache();
  });
});
