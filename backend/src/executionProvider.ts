/**
 * Execution-plane readiness is deliberately code-owned, never environment-owned.
 * A configuration string cannot turn an ordinary authenticated agent into a
 * secure sandbox. Until a reviewed provider implementation is installed, the
 * production provider remains unavailable and claims fail closed.
 */
export interface ExecutionProviderReadiness {
  readonly kind: "unavailable" | "protocol-test-only";
  readonly available: boolean;
  readonly executesUntrustedCode: boolean;
}

const unavailableProvider: ExecutionProviderReadiness = Object.freeze({
  kind: "unavailable",
  available: false,
  executesUntrustedCode: false
});

let activeProvider: ExecutionProviderReadiness = unavailableProvider;

export function getExecutionProviderReadiness(): ExecutionProviderReadiness {
  // The test adapter is intentionally incapable of running code and only exists
  // to exercise the legacy agent protocol in Vitest.
  if (process.env.NODE_ENV !== "test") return unavailableProvider;
  return activeProvider;
}

export function installProtocolTestProvider(): () => void {
  if (process.env.NODE_ENV !== "test") throw new Error("The protocol test provider is only available under NODE_ENV=test.");
  activeProvider = Object.freeze({ kind: "protocol-test-only", available: true, executesUntrustedCode: false });
  return () => { activeProvider = unavailableProvider; };
}
