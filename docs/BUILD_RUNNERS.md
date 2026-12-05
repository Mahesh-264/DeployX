# DeployX build runner execution boundary

## Current implementation state

DeployX contains the Phase 5 control plane: runner enrollment and revocation, hashed credentials, workspace/project scoping, queue wake-up records, atomic job claims, leases and retries, cancellation requests, structured logs, redaction, and deployment state transitions.

There is **no isolated execution provider in this repository**. The API, BullMQ worker, and registered runner protocol do not clone repositories or execute build commands. `RUNNER_EXECUTION_PROVIDER` is not a supported configuration switch. Setting it cannot enable claims. Production runner claims return HTTP 503, deployments remain queued with a waiting reason, and the runner list reports `executionProviderConfigured: false`. A protocol-only fixture is available to Vitest and cannot run untrusted code.

Runner status reports are not proof of a live release. The runner API rejects `SUCCESS` with HTTP 409. A deployment must remain `VERIFYING` until a future trusted release verifier has independently confirmed deployment health; no current endpoint can mark it live.

## Existing control-plane API

- `POST /api/runners` — Owner/Admin enrollment with `{ name, credential, projectId? }`. The caller generates and retains the high-entropy credential. DeployX stores only its SHA-256 hash and does not return the credential.
- `GET /api/runners` — authenticated workspace-scoped runner status and provider readiness.
- `DELETE /api/runners/:runnerId` — Owner/Admin revocation.
- `POST /api/runner-agent/heartbeat` — authenticated agent heartbeat.
- `POST /api/runner-agent/claim` — authenticated claim. In production this returns 503 until a reviewed secure execution provider is implemented and installed in code.
- `PATCH /api/runner-agent/jobs/:deploymentId/status` — ordered stage/failure updates. `SUCCESS` is rejected because runner attestation is not independent health verification.
- `POST /api/runner-agent/jobs/:deploymentId/logs` — structured, redacted logs.

Agent calls use `X-Runner-Token` over TLS. Credentials and environment secrets are never included in job payloads. The job contract reports CPU, RAM, disk, timeout, and network policy as desired limits; **these values are not enforced by the current control plane**.

## Selected target architecture

For this AWS-oriented deployment, the recommended first production execution plane is one disposable Amazon ECS Fargate task per job, launched by a separately permissioned provider service. Fargate gives each task a distinct isolation boundary and does not share a task kernel, CPU, memory, storage, or network interface with other Fargate tasks. This is a stronger fit for untrusted repository code than containers on a shared EC2 host. See [ECS shared responsibility](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/security-shared-model.html) and [Fargate security considerations](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-security-considerations.html).

The provider must own the entire trusted path: obtain a short-lived GitHub installation token, fetch a pinned branch/commit into a private staging area, remove credentials before build execution, start the task without application/platform secrets, enforce CPU/memory/task ephemeral storage and timeout, and destroy the task and staging material on completion or cancellation. The task should have no general Internet egress: only explicitly required package mirrors or an egress proxy should be reachable. IAM task roles must be empty or narrowly scoped; the control plane must never pass its AWS credentials into a task. A deployment result must be separately checked against a configured health target before any trusted control-plane path marks it live.

Fargate is the recommended initial tradeoff because AWS operates the hosts and each task has a stronger boundary than a shared EC2 Docker worker. Its costs scale with requested vCPU, memory, and storage for task runtime (including image pull), and there are per-task minimum billing increments; see [current Fargate pricing](https://aws.amazon.com/fargate/pricing/). Network egress, image storage, logs, and control-plane services add costs. The precise estimate depends on region, task size, concurrency, build duration, and egress, so it must be calculated before provisioning.

Alternatives considered:

- **Dedicated ephemeral EC2 workers:** potentially lower cost at sustained utilization and allow control over Firecracker or hardened container runtimes, but require worker-image patching, host lifecycle management, capacity scaling, secure cleanup, and stronger operational ownership. Ordinary Docker containers on EC2 share the host kernel and are not sufficient by themselves for hostile builds. EC2 charges for instance runtime and attached storage; see [EC2 On-Demand pricing](https://aws.amazon.com/ec2/pricing/on-demand/).
- **Firecracker/microVM pool:** provides a strong per-job boundary and may improve density/cost at scale, but requires a dedicated Linux fleet, KVM, a carefully secured host agent, image management, networking, scheduling, and monitoring. It is not provisioned or present in this repository.
- **Shared Docker daemon/container service:** rejected as a direct implementation for this threat model. A host Docker socket, privileged container, shared host credentials, or permissive egress would violate the execution boundary.

ECS/Fargate does not automatically implement DeployX's complete network policy, token isolation, health verification, or tenant scoping. Those are provider responsibilities and remain unimplemented here.

## Exact work still required before enabling claims

1. Provision a dedicated AWS account or isolated workload account, ECS cluster/capacity, private subnets, security groups, task execution role, narrowly scoped task role, image repository, encrypted short-lived staging storage, and log retention. Configure budgets/alerts before load testing.
2. Implement a provider adapter and service identity (prefer workload identity and mutual TLS/service authentication). The adapter must reject untrusted tenant IDs from the task; derive project/workspace scope from the persisted deployment.
3. Implement GitHub installation-token checkout in the trusted provider service, pinning immutable commit SHA and keeping the token out of the task filesystem, environment, command arguments, logs, and process tree.
4. Enforce per-task CPU, RAM, ephemeral disk, timeout, process cleanup, network deny-by-default, and cancellation. Prove these constraints with adversarial tests and provider telemetry.
5. Define a release target and independent health-check policy. Only a trusted verifier may transition from `VERIFYING` to a live/success state; validate DNS/IP resolution and redirect chains to prevent SSRF, and require bounded timeouts and response criteria.
6. Add staged rollout, capacity limits, abuse controls, task cleanup reconciliation, crash recovery, and operational alarms. Run harmless real repository builds in the provisioned account and record evidence before enabling the provider in production.

Until those steps and tests are complete, do not configure or advertise a production runner provider. No real repository code has been executed by this repository's runner implementation.
