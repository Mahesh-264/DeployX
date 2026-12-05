import { describe, expect, it } from "vitest";
import { createRunnerCredential, hashRunnerCredential, redactRunnerLog } from "../src/runnerSecurity";
import { publicRepositoryReference } from "../src/runnerContract";
import { getExecutionProviderReadiness } from "../src/executionProvider";

describe("runner credential and log safety", () => {
  it("fails closed when a provider environment variable is set without a provider implementation", () => {
    const oldNodeEnv = process.env.NODE_ENV;
    const oldProvider = process.env.RUNNER_EXECUTION_PROVIDER;
    process.env.NODE_ENV = "production";
    process.env.RUNNER_EXECUTION_PROVIDER = "remote-isolated";
    try {
      expect(getExecutionProviderReadiness()).toEqual({ kind: "unavailable", available: false, executesUntrustedCode: false });
    } finally {
      if (oldNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = oldNodeEnv;
      if (oldProvider === undefined) delete process.env.RUNNER_EXECUTION_PROVIDER;
      else process.env.RUNNER_EXECUTION_PROVIDER = oldProvider;
    }
  });

  it("creates high-entropy credentials that are represented by a one-way hash", () => {
    const first = createRunnerCredential();
    const second = createRunnerCredential();
    expect(first).toMatch(/^dxr_[A-Za-z0-9_-]{43}$/);
    expect(second).not.toBe(first);
    expect(hashRunnerCredential(first)).not.toContain(first);
    expect(hashRunnerCredential(first)).toHaveLength(64);
  });

  it("redacts known secret values and common credential patterns", () => {
    const output = redactRunnerLog("token=runner-token Bearer opaque-bearer-secret known-env-secret", ["known-env-secret"]);
    expect(output).not.toContain("runner-token");
    expect(output).not.toContain("opaque-bearer-secret");
    expect(output).not.toContain("known-env-secret");
    expect(output).toContain("[REDACTED]");
  });

  it("strips embedded URL credentials and query strings from runner job references", () => {
    expect(publicRepositoryReference("https://token:private@github.com/org/repo.git?access_token=secret#branch"))
      .toBe("https://github.com/org/repo.git");
    expect(publicRepositoryReference("file:///etc/passwd")).toBeNull();
  });
});
