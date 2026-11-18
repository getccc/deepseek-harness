# Agent Note: recover an interrupted Team credential rotation

Status: implemented

English | [中文](2026-11-18-team-refresh-recovery.zh.md)

## Problem

A Runner can lose a refresh response or fail to save it after the Control Plane has consumed the old refresh token. The next call presents the consumed token and the [reuse policy](../architecture/2026-08-29-device-binding-proves-possession.md) revokes the family. [Sharing one pending refresh](2026-09-04-callers-waking-to-one-lapsing-token-share-one-refresh.md) coordinates callers in one Runner. A lost response or another Runner using the same credential record crosses that process's lifetime.

## Decision

The Runner saves a random successor in the credential record before sending its signed digest. The Control Plane commits the digest, an access token, and consumption of the predecessor in one SQLite transaction. When the same signed rotation comes back, the Control Plane acknowledges the commit with the successor's expiry. The Runner has the successor plaintext and can use it to request a fresh access token. An exchange that presents a spent token for a different rotation still revokes the family.

Saving the proposal and writing back the result each use the credential provider's serialized update. This lets Runners sharing the file reuse the same proposal and keeps a late response from restoring credentials after sign-out or replacing a newer binding.

## Alternatives considered

**Return the prior response during a grace period.** A captured request could recover usable credentials during that period. Acknowledging the commit leaves the successor plaintext with the Runner and the Control Plane can keep only token hashes.

**Hold a local lock across the exchange.** A lock could serialize other Runners, but the outcome can still be lost between the server commit and the local write.

## Consequences

Recovering a lost committing response takes one additional rotation to obtain an access token. Already revoked families require a new sign-in. The fault-injection tests cover a lost committing response, a failed local write followed by restart, concurrent Runners sharing a store, and sign-out before a late response. The device authorization tests verify that a repeated acknowledgement carries no credentials and a different rotation still revokes the family.
