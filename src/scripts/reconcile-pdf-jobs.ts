import { disconnectDatabase, prisma } from "../infrastructure/database/prisma.js";
import { env } from "../config/env.js";
import { getStorageProvider } from "../infrastructure/storage/storage.service.js";
import { getPdfRecoveryAction } from "../modules/finalization/pdf-job-policy.js";

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

const parseOptions = () => {
    const args = process.argv.slice(2);
    let apply = false;
    let dryRun = false;
    let limit = DEFAULT_LIMIT;
    for (let index = 0; index < args.length; index += 1) {
        const option = args[index];
        if (option === "--apply") {
            if (apply) throw new Error("--apply can only be specified once.");
            apply = true;
        } else if (option === "--dry-run") {
            if (dryRun) throw new Error("--dry-run can only be specified once.");
            dryRun = true;
        } else if (option === "--limit") {
            if (args[index + 1] === undefined || args[index + 1]?.startsWith("--")) {
                throw new Error("--limit requires a number.");
            }
            limit = Number(args[index + 1]);
            index += 1;
        } else {
            throw new Error(`Unknown option: ${option}`);
        }
    }
    if (dryRun && apply) throw new Error("Choose either --dry-run or --apply.");
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
        throw new Error(`--limit must be an integer between 1 and ${MAX_LIMIT}.`);
    }
    return { apply, limit };
};

const artifactExistsAndMatchesMetadata = async (
    artifact: {
        sizeBytes: bigint;
        checksumSha256: string;
        asset: {
            status: string;
            purpose: string;
            mimeType: string;
            sizeBytes: bigint;
            checksum: string | null;
            bucket: string;
            objectKey: string;
            deletedAt: Date | null;
        };
    },
): Promise<"VALID" | "MISSING" | "UNAVAILABLE"> => {
    const asset = artifact.asset;
    if (
        asset.status !== "READY" ||
        asset.purpose !== "SIGNED_PDF" ||
        asset.mimeType !== "application/pdf" ||
        asset.deletedAt ||
        asset.sizeBytes !== artifact.sizeBytes ||
        asset.checksum !== artifact.checksumSha256
    ) {
        return "MISSING";
    }
    if (!env.STORAGE_ENABLED) return "UNAVAILABLE";
    try {
        const head = await getStorageProvider().headObject({
            bucket: asset.bucket,
            key: asset.objectKey,
        });
        const checksum = head.metadata.checksumsha256
            ?? head.metadata.checksumSha256
            ?? head.metadata["checksum-sha256"];
        return head.contentLength === Number(artifact.sizeBytes) &&
            head.contentType === "application/pdf" &&
            checksum?.toLowerCase() === artifact.checksumSha256.toLowerCase()
            ? "VALID"
            : "MISSING";
    } catch (error) {
        const record = typeof error === "object" && error !== null
            ? error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } }
            : null;
        const name = typeof record?.name === "string" ? record.name : "";
        const status = record?.$metadata?.httpStatusCode;
        return status === 404 || name === "NotFound" || name === "NoSuchKey"
            ? "MISSING"
            : "UNAVAILABLE";
    }
};

const applyRecoveryAction = async (
    envelopeId: string,
    revisionId: string,
    action: string,
): Promise<boolean> => prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "envelopes"
        WHERE "id" = ${envelopeId}::UUID
          AND "current_revision_id" = ${revisionId}::UUID
          AND "status" = 'FINALIZING'
          AND "deleted_at" IS NULL
        FOR UPDATE
    `;
    if (locked.length !== 1) return false;

    const [requiredCount, completedCount, job] = await Promise.all([
        tx.revisionRecipient.count({
            where: { envelopeRevisionId: revisionId, role: { not: "CC" } },
        }),
        tx.revisionRecipient.count({
            where: { envelopeRevisionId: revisionId, role: { not: "CC" }, status: "COMPLETED" },
        }),
        tx.pdfGenerationJob.findUnique({ where: { envelopeRevisionId: revisionId } }),
    ]);
    if (requiredCount === 0 || completedCount !== requiredCount) return false;

    if (action !== "REPAIR_ENVELOPE_STATUS" && await tx.finalizationArtifact.findFirst({
        where: { envelopeRevisionId: revisionId, artifactType: "SIGNED_PDF" },
        select: { id: true },
    })) return false;

    if (action === "QUEUE_MISSING_JOB") {
        await tx.pdfGenerationJob.upsert({
            where: { envelopeRevisionId: revisionId },
            create: { envelopeRevisionId: revisionId, envelopeId, status: "PENDING" },
            update: {},
        });
        return true;
    }

    if (action === "REQUEUE_TRANSIENT_FAILURE" || action === "REQUEUE_MISSING_ARTIFACT") {
        if (!job || !["FAILED", "COMPLETED"].includes(job.status)) return false;
        await tx.pdfGenerationJob.update({
            where: { id: job.id },
            data: {
                status: "PENDING",
                attempts: 0,
                availableAt: new Date(),
                lockedAt: null,
                lockExpiresAt: null,
                lockToken: null,
                startedAt: null,
                completedAt: null,
                lastError: null,
                lastErrorCode: null,
            },
        });
        return true;
    }

    if (action === "REPAIR_ENVELOPE_STATUS") {
        const artifact = await tx.finalizationArtifact.findFirst({
            where: {
                envelopeRevisionId: revisionId,
                artifactType: "SIGNED_PDF",
                asset: {
                    is: {
                        status: "READY",
                        purpose: "SIGNED_PDF",
                        deletedAt: null,
                    },
                },
            },
            select: { publishedAt: true },
        });
        if (!artifact) return false;
        if (job && job.status !== "COMPLETED") {
            await tx.pdfGenerationJob.update({
                where: { id: job.id },
                data: {
                    status: "COMPLETED",
                    completedAt: artifact.publishedAt,
                    lockedAt: null,
                    lockExpiresAt: null,
                    lockToken: null,
                    lastError: null,
                    lastErrorCode: null,
                },
            });
        }
        await tx.envelope.update({
            where: { id: envelopeId },
            data: { status: "COMPLETED", completedAt: artifact.publishedAt },
        });
        return true;
    }

    return false;
});

async function main() {
    const { apply, limit } = parseOptions();
    const envelopes = await prisma.envelope.findMany({
        where: {
            status: "FINALIZING",
            deletedAt: null,
            currentRevisionId: { not: null },
        },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
        take: limit,
        select: {
            id: true,
            currentRevisionId: true,
            currentRevision: {
                select: {
                    id: true,
                    recipients: { select: { role: true, status: true } },
                    pdfGenerationJob: {
                        select: {
                            status: true,
                            lastErrorCode: true,
                            attempts: true,
                            availableAt: true,
                            lockExpiresAt: true,
                        },
                    },
                    finalizationArtifacts: {
                        where: { artifactType: "SIGNED_PDF" },
                        select: {
                            publishedAt: true,
                            sizeBytes: true,
                            checksumSha256: true,
                            asset: {
                                select: {
                                    status: true,
                                    purpose: true,
                                    mimeType: true,
                                    sizeBytes: true,
                                    checksum: true,
                                    bucket: true,
                                    objectKey: true,
                                    deletedAt: true,
                                },
                            },
                        },
                    },
                },
            },
        },
    });

    const results: Array<Record<string, unknown>> = [];
    for (const envelope of envelopes) {
        const revision = envelope.currentRevision;
        if (!revision || revision.id !== envelope.currentRevisionId) continue;
        const required = revision.recipients.filter((recipient) => recipient.role !== "CC");
        if (required.length === 0 || required.some((recipient) => recipient.status !== "COMPLETED")) {
            results.push({ envelopeId: envelope.id, revisionId: revision.id, action: "SKIP_INCOMPLETE_SIGNING" });
            continue;
        }
        const artifact = revision.finalizationArtifacts[0];
        const storageStatus = artifact
            ? await artifactExistsAndMatchesMetadata(artifact)
            : "MISSING";
        const action = storageStatus === "UNAVAILABLE"
            ? "SKIP_STORAGE_UNAVAILABLE"
            : getPdfRecoveryAction({
                jobStatus: revision.pdfGenerationJob?.status ?? null,
                lastErrorCode: revision.pdfGenerationJob?.lastErrorCode ?? null,
                hasValidSignedPdf: storageStatus === "VALID",
                hasPublishedArtifact: Boolean(artifact),
                envelopeCompleted: false,
            });
        const applied = apply && action !== "NONE" && action !== "SKIP_STORAGE_UNAVAILABLE" && action !== "REVIEW_PUBLISHED_ARTIFACT"
            ? await applyRecoveryAction(envelope.id, revision.id, action)
            : false;
        results.push({
            envelopeId: envelope.id,
            revisionId: revision.id,
            jobStatus: revision.pdfGenerationJob?.status ?? null,
            attempts: revision.pdfGenerationJob?.attempts ?? null,
            availableAt: revision.pdfGenerationJob?.availableAt ?? null,
            lockExpiresAt: revision.pdfGenerationJob?.lockExpiresAt ?? null,
            lastErrorCode: revision.pdfGenerationJob?.lastErrorCode ?? null,
            storageStatus,
            action,
            applied,
        });
    }

    console.log(JSON.stringify({
        mode: apply ? "apply" : "dry-run",
        scanned: envelopes.length,
        limit,
        results,
    }, null, 2));
}

main()
    .catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : "PDF job reconciliation failed.");
        process.exitCode = 1;
    })
    .finally(async () => disconnectDatabase());
