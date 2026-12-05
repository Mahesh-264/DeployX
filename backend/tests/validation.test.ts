import { describe, expect, it } from "vitest";
import { z } from "zod";

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128)
});

describe("registration input validation", () => {
  it("accepts valid registration details", () => {
    expect(registerSchema.safeParse({
      name: "Demo User", email: "demo@example.com", password: "long-enough-password"
    }).success).toBe(true);
  });

  it("rejects weak passwords", () => {
    expect(registerSchema.safeParse({
      name: "Demo User", email: "demo@example.com", password: "weak"
    }).success).toBe(false);
  });

  it("rejects malformed email addresses", () => {
    expect(registerSchema.safeParse({
      name: "Demo User", email: "not-an-email", password: "long-enough-password"
    }).success).toBe(false);
  });
});
