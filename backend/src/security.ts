import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "./config";

function activeKeyId() { return process.env.ENVIRONMENT_ENCRYPTION_KEY_ID || env.ENVIRONMENT_ENCRYPTION_KEY_ID; }
function encryptionKey(keyId = activeKeyId()) {
  const ringRaw = process.env.ENVIRONMENT_ENCRYPTION_KEYS || env.ENVIRONMENT_ENCRYPTION_KEYS;
  const ring: Record<string, string> = ringRaw ? JSON.parse(ringRaw) : {};
  const legacy = process.env.ENVIRONMENT_ENCRYPTION_KEY || env.ENVIRONMENT_ENCRYPTION_KEY;
  if (legacy) ring[activeKeyId()] = legacy;
  const encoded = ring[keyId];
  if (!encoded) throw new Error(`Encryption key ${keyId} is unavailable`);
  const key = Buffer.from(encoded, "base64");
  const legacyKey = process.env.ENVIRONMENT_ENCRYPTION_KEY || env.ENVIRONMENT_ENCRYPTION_KEY;
  if (key.length !== 32 && keyId === activeKeyId() && legacyKey && encoded === legacyKey && legacyKey.length >= 32) return createHash("sha256").update(legacyKey).digest();
  if (key.length !== 32) throw new Error(`Encryption key ${keyId} must be exactly 32 bytes`);
  return key;
}
export function encryptSecret(value: string) {
  const iv = randomBytes(12);
  const keyId = activeKeyId();
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(keyId), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v2:${keyId}:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${ciphertext.toString("base64")}`;
}
export function decryptSecret(value: string) {
  const parts = value.split(":");
  let keyId: string, iv: string, tag: string, ciphertext: string;
  if (parts[0] === "v2" && parts.length === 5) [, keyId, iv, tag, ciphertext] = parts;
  else if (parts[0] === "v1" && parts.length === 4) { keyId = activeKeyId(); [, iv, tag, ciphertext] = parts; }
  else throw new Error("Unsupported encrypted secret format");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(keyId), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]).toString("utf8");
}
export function verifyGithubSignature(raw: Buffer, signature: string | undefined, secret: string | undefined) {
  if (!signature?.startsWith("sha256=") || !secret) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`);
  const supplied = Buffer.from(signature);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
