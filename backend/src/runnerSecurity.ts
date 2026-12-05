import { createHash, randomBytes } from "node:crypto";

export function createRunnerCredential() {
  return `dxr_${randomBytes(32).toString("base64url")}`;
}

export function hashRunnerCredential(credential: string) {
  return createHash("sha256").update(credential, "utf8").digest("hex");
}

/** Redact known secret values and common credential-shaped log output. */
export function redactRunnerLog(message: string, secretValues: string[]) {
  let redacted = message;
  for (const secret of secretValues) {
    if (secret.length > 0) redacted = redacted.split(secret).join("[REDACTED]");
  }
  return redacted
    .replace(/\b(bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi, "$1[REDACTED]")
    .replace(/\b((?:password|passwd|token|secret|private[_-]?key|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]");
}
