# Environment secret key management

## Current local key ring

Environment values marked secret use AES-256-GCM. Each stored value has its own random 96-bit nonce and authentication tag. Ciphertext records include a format version and key ID (`v2:<key-id>:<nonce>:<tag>:<ciphertext>`). The backend accepts `ENVIRONMENT_ENCRYPTION_KEYS` as a JSON object of Base64 encoded 32-byte keys and `ENVIRONMENT_ENCRYPTION_KEY_ID` as the active key. Keep all decryption keys in the ring until stored values and historical snapshots have been rotated.

To rotate local keys, add a new random key to the ring, set its ID as active, restart the backend, then call `POST /api/workspaces/:workspaceId/encryption/rotate` as workspace Owner. The operation re-encrypts live secrets and encrypted secret values embedded in snapshots in one database transaction. Verify the reported counts and application health before removing the old key. The key itself must be delivered through the deployment secret manager; never commit it or put it in logs.

## Managed KMS production design

The current process key ring is intended for local development and controlled tests. For production, replace direct master-key loading with an envelope encryption provider backed by AWS KMS:

1. Configure a customer managed KMS key with rotation enabled and a narrowly scoped workload IAM role. The API and worker may call `kms:GenerateDataKey` and `kms:Decrypt` only for the designated key ARN and encryption context.
2. For each secret write, call `GenerateDataKey(AES_256)` with an encryption context containing the workspace ID, project ID, environment ID, and variable key. Encrypt the plaintext using the returned 256-bit data key and a fresh AES-GCM nonce.
3. Persist only AES-GCM ciphertext, nonce, authentication tag, KMS encrypted data key, KMS key ARN/version metadata, and the non-secret encryption context. Discard the plaintext data key and plaintext value from memory as soon as possible.
4. On read by a trusted build runner, authorize workspace/project/environment access first, call `Decrypt` on the encrypted data key with the exact encryption context, then decrypt in memory. Do not return values from ordinary API endpoints or include them in logs, traces, error messages, or audit details.
5. For KMS key migration, grant decrypt on the old key and generate data keys under the new key. Rewrap each encrypted data key using KMS without exposing the secret plaintext, update records transactionally, track progress, and retain old-key decrypt permission until all live records and snapshots are verified. KMS automatic key rotation changes backing key material while preserving the key ARN; it does not replace this explicit migration when changing key ARNs.
6. Use a durable rotation job with per-record checkpoints, retries, concurrency limits, and audit counts. Test restore from backups and rotation against historical snapshots before retiring the old KMS key.

The AWS SDK/KMS provider, IAM role setup, and managed deployment integration are not implemented in this repository yet. Production configuration validation rejects an absent or malformed active key ring; the local `.env` key ring is excluded from version control.
