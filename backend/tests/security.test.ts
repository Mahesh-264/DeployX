import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, verifyGithubSignature } from "../src/security";

describe("GitHub webhook signature verification", () => {
  const body = Buffer.from('{"action":"opened"}');
  const secret = "test-webhook-secret";
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  it("accepts a valid HMAC over the exact raw request body", () => {
    expect(verifyGithubSignature(body, signature, secret)).toBe(true);
  });
  it("rejects a changed payload, missing secret, and malformed signature", () => {
    expect(verifyGithubSignature(Buffer.from('{"action":"closed"}'), signature, secret)).toBe(false);
    expect(verifyGithubSignature(body, signature, undefined)).toBe(false);
    expect(verifyGithubSignature(body, "sha1=bad", secret)).toBe(false);
  });
});

describe("environment secret encryption", () => {
  it("encrypts at rest, decrypts for trusted use, and fails closed without a key", () => {
    const previous = process.env.ENVIRONMENT_ENCRYPTION_KEY;
    process.env.ENVIRONMENT_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    try {
      const encrypted = encryptSecret("production-token");
      expect(encrypted).not.toContain("production-token");
      expect(decryptSecret(encrypted)).toBe("production-token");
      process.env.ENVIRONMENT_ENCRYPTION_KEY = "short";
      expect(() => encryptSecret("x")).toThrow();
    } finally {
      if (previous === undefined) delete process.env.ENVIRONMENT_ENCRYPTION_KEY;
      else process.env.ENVIRONMENT_ENCRYPTION_KEY = previous;
    }
  });
});
