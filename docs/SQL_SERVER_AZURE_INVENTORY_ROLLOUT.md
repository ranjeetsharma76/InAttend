# Azure inventory rollout: review draft

Status: **no Azure resources exist or have been created by this work; production gate remains closed**. The database-per-company startup remains disabled. This is an operator review plan, not an authorization to deploy, lock retention, or modify InAttend.

## Prepared artifacts

- `deploy/azure/inventory-foundation.review.bicep` is a parameterized **uncompiled, undeployed draft** for a new StorageV2 account and container. It enables blob versioning and version-level immutability capability, disables anonymous and shared-key access, limits public-network access to supplied IPv4 ranges, and assigns a specified managed identity the container-scoped Storage Blob Data Reader role.
- The template **does not create or lock a retention policy**. Azure's version-level immutability capability is not itself a locked policy. The application reader will reject a version without a locked, unexpired policy. Enabling version-level immutability on a container is itself an immutable configuration choice; do not deploy before the storage owner reviews it.
- `scripts/review-mssql-company-discovery.mjs` prints four SQL procedure candidates, the existing scope-function source and their hashes. The result is explicitly unapproved, does not connect to SQL Server, and must not become the trusted production manifest without independent review and release approval.
- `server/azure-inventory-checkpoint.js` compares a separately authenticated head before and after a blob read. `server/azure-inventory-checkpoint-plan.js` rejects a stale, skipped, forked or mismatched proposed advance. These are protocol components only: no checkpoint is created, persisted or independently authenticated by this repository.

## Decisions and inputs still required

1. Azure subscription and resource group, unique storage-account and container names, region, redundancy and storage retention duration; cost and deletion protections must be reviewed by the owner.
2. A managed identity and exact public IPv4 egress ranges for the reader. This draft is compatible with the current public-endpoint-only reader. A private endpoint requires a separately reviewed network design and reader change; do not disable the existing DNS/IP checks.
3. A separate inventory writer, controlled independently of the application runtime, with least-privilege RBAC and a documented approval process. The reader gets no write or policy-management permissions. Review inherited permissions and the deployment identity as well.
4. A separately administered, authenticated and rollback-resistant checkpoint authority that stores the current installation ID, storage location, exact blob version, digest, sequence and update time. Neither the blob store nor application-controlled configuration alone proves the latest checkpoint. No such authority is implemented or provisioned here.
5. An independent reviewer and a controlled release mechanism for the procedure and scope-function manifest, including ownership chains, signatures, all discovery operations, identity lifecycle and effective grants.

## Proposed sequence, after separate deployment approval

1. Validate the template with the Azure CLI/Bicep toolchain, run a scoped what-if, and review billing, access, recovery, role inheritance and account deletion controls. No Bicep toolchain or Azure account was available in this workspace.
2. Create the storage foundation in a disposable Azure resource group first. Verify actual storage settings and identity access. Separately configure and review an appropriate version-level retention policy, then lock it only after approval; locking is irreversible for the policy's retention protections.
3. Provision a separately controlled checkpoint authority. Define authentication, monotonic compare-and-swap, initialization, signer/admin separation, durable audit, clock/freshness handling, recovery and external monitoring. `azure-inventory-checkpoint-plan.js` is only an offline transition check and cannot provide these properties.
4. Publish a synthetic inventory to a locked blob version. Independently establish and verify the checkpoint pins; run positive and negative checks for wrong version, digest, installation, sequence, expired or unlocked retention, missing access, rollback, equivocation and a checkpoint change during a read.
5. Review the procedure candidate SQL and signed release process; verify exact deployed definitions, dependencies, ownership, privileges and effective impersonation. Run the full application and recovery drills on disposable SQL Server databases with 0068 excluded.
6. Complete the independent no-RLS go-live gate and the operational readiness checks. Only then prepare a concrete rollout and rollback plan for separate approval. The current gate cannot return an approval.

## Security boundaries and limits

The reader uses managed identity and an exact version/digest/sequence pin, but an attacker who can roll back both the blob pin and the checkpoint authority can still replay an old state. The checkpoint must be governed separately, with independently protected monotonic history. Blob versioning is not a substitute for account/container deletion protections. Avoid logging tokens, credentials, connection strings or sensitive inventory records.

Microsoft references: [version-level immutability](https://learn.microsoft.com/en-us/azure/storage/blobs/immutable-version-level-worm-policies), [blob versioning](https://learn.microsoft.com/en-us/azure/storage/blobs/versioning-overview), and [Storage Blob Data Reader](https://learn.microsoft.com/en-us/azure/role-based-access-control/built-in-roles/storage#storage-blob-data-reader).
