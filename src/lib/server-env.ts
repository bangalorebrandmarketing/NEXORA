import "server-only";
import { z } from "zod";

// Server-only configuration. Importing this file from a client component fails
// the build (server-only), so secrets cannot reach browser bundles.
const schema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
  APP_BASE_URL: z.url().default("http://localhost:3000"),
  APP_ENV: z.enum(["development", "staging", "production", "test"]).default("development"),
  ENCRYPTION_KEY: z.string().min(32).optional(),
});

export type ServerEnv = z.infer<typeof schema>;
let cached: ServerEnv | undefined;
export function serverEnv(): ServerEnv {
  cached ??= schema.parse(process.env);
  return cached;
}
