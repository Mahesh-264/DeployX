import dotenv from "dotenv";
dotenv.config({ path: process.env.ENV_FILE || ".env" });
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6380"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must contain at least 32 characters"),
  JWT_EXPIRES_IN: z.string().default("8h"),
  PORT: z.coerce.number().default(4100),
  FRONTEND_ORIGIN: z.string().url().default("http://localhost:5173"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  ENVIRONMENT_ENCRYPTION_KEY: z.string().optional(),
  ENVIRONMENT_ENCRYPTION_KEYS: z.string().optional(),
  ENVIRONMENT_ENCRYPTION_KEY_ID: z.string().default("local-v1"),
  GITHUB_APP_ID: z.string().optional(),
  GITHUB_APP_PRIVATE_KEY: z.string().optional(),
  GITHUB_APP_SLUG: z.string().optional(),
  GITHUB_WEBHOOK_SECRET: z.string().optional(),
  GITHUB_TEST_ADAPTER_ENABLED: z.string().default("false").transform(v => v === "true"),
  API_PUBLIC_URL: z.string().url().default("http://localhost:4100")
}).superRefine((value, ctx) => {
  let keyRing: Record<string, string> = {};
  try { keyRing = value.ENVIRONMENT_ENCRYPTION_KEYS ? JSON.parse(value.ENVIRONMENT_ENCRYPTION_KEYS) : {}; }
  catch { ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["ENVIRONMENT_ENCRYPTION_KEYS"], message: "Must be a JSON object of key IDs to Base64 keys" }); }
  if (value.ENVIRONMENT_ENCRYPTION_KEY) keyRing[value.ENVIRONMENT_ENCRYPTION_KEY_ID] = value.ENVIRONMENT_ENCRYPTION_KEY;
  for (const [keyId, encoded] of Object.entries(keyRing)) {
    const legacyRawKey = keyId === value.ENVIRONMENT_ENCRYPTION_KEY_ID && encoded === value.ENVIRONMENT_ENCRYPTION_KEY && encoded.length >= 32;
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(keyId) || (Buffer.from(encoded, "base64").length !== 32 && !legacyRawKey)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["ENVIRONMENT_ENCRYPTION_KEYS"], message: "Each key must be 32 Base64-decoded bytes; legacy raw keys must be at least 32 characters" });
  }
  if (Object.keys(keyRing).length && !keyRing[value.ENVIRONMENT_ENCRYPTION_KEY_ID]) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["ENVIRONMENT_ENCRYPTION_KEY_ID"], message: "The active key ID must exist in the configured key ring" });
  if (value.NODE_ENV === "production" && (!keyRing[value.ENVIRONMENT_ENCRYPTION_KEY_ID] || !value.ENVIRONMENT_ENCRYPTION_KEYS)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["ENVIRONMENT_ENCRYPTION_KEYS"], message: "Production requires a managed encryption key ring and active key ID" });
});

export const env = schema.parse(process.env);
