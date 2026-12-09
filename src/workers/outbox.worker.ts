import { randomUUID } from "node:crypto";

import { prisma, disconnectDatabase } from "../infrastructure/database/prisma.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { emailRuntimeSummary } from "../config/email-runtime.js";
import { decryptInvitationPayload, hashInvitationToken } from "../common/security/invitation-crypto.js";
import { emailService } from "../infrastructure/email/email.service.js";
import type { EmailDeliveryResult, SigningInvitationVariant } from "../infrastructure/email/email.types.js";
import { accountEmailSchema } from "../modules/auth/account-email.js";
import { accountCodeDigest, accountCodeKind, hashAuthOtp } from "../modules/auth/auth-otp.js";
import { createCompletionAccessToken } from "../modules/finalization/completion-link.js";
import { revisionService } from "../modules/revisions/revision.service.js";
import type { Prisma } from "../generated/prisma/client.js";

interface InvitationPayload {
    revisionId: string;
    sessionId: string;
    recipientId: string;
    recipientName: string;
    recipientEmail: string;
    envelopeTitle: string;
    envelopeSubject: string;
    creatorMessage: string | null;
    creatorName: string | null;
    signingLink: string;
    expiresAt: string;
    variant?: SigningInvitationVariant;
    approver?: boolean;
}

interface ClaimedEvent {
    id: string;
    eventType: string;
    envelopeId: string | null;
    aggregateId: string;
    payload: unknown;
    attempts: number;
    lockToken: string;
}

export const claimOutboxBatch = async (limit = env.OUTBOX_WORKER_BATCH_SIZE, jobId?: string) =>
    prisma.$transaction(async (tx) => {
        const lockToken = randomUUID();
        const leaseSeconds = env.OUTBOX_CLAIM_LEASE_SECONDS;
        return tx.$queryRaw<ClaimedEvent[]>`
            WITH candidates AS (
                SELECT "id"
                FROM "outbox_events"
                WHERE (("event_type" IN ('SIGNING_INVITATION_REQUESTED', 'ENVELOPE_FINALIZED', 'RECIPIENT_ACTION_COMPLETED')
                    AND "aggregate_type" = 'EnvelopeRevision') OR
                    ("event_type" = 'ACCOUNT_EMAIL_REQUESTED' AND "aggregate_type" = 'Account'))
                  AND (${jobId ?? null}::UUID IS NULL OR "id" = ${jobId ?? null}::UUID)
                  AND (${jobId === undefined} OR "attempts" < ${env.OUTBOX_MAX_ATTEMPTS})
                  AND (
                       ("status" = 'PENDING' AND "available_at" <= CURRENT_TIMESTAMP)
                       OR ("status" = 'PROCESSING' AND ("lock_expires_at" IS NULL OR "lock_expires_at" <= CURRENT_TIMESTAMP))
                  )
                ORDER BY "available_at", "created_at", "id"
                FOR UPDATE SKIP LOCKED
                LIMIT ${limit}
            )
            UPDATE "outbox_events" event
            SET "status" = 'PROCESSING',
                "locked_at" = CURRENT_TIMESTAMP,
                "lock_expires_at" = CURRENT_TIMESTAMP + (${leaseSeconds}::TEXT || ' seconds')::INTERVAL,
                "lock_token" = ${lockToken}::UUID,
                "attempts" = "attempts" + 1,
                "updated_at" = CURRENT_TIMESTAMP
            FROM candidates
            WHERE event."id" = candidates."id"
              AND event."status" IN ('PENDING', 'PROCESSING')
            RETURNING event."id", event."event_type" AS "eventType",
                      event."envelope_id" AS "envelopeId",
                      event."aggregate_id" AS "aggregateId",
                      event."payload", event."attempts", event."lock_token" AS "lockToken"
        `;
    }, { maxWait: 5_000, timeout: 10_000 });

class PermanentEmailFailure extends Error {
    constructor(message: string, readonly category?: string) { super(message); }
}
class AmbiguousEmailFailure extends PermanentEmailFailure {
    constructor() { super("SES acceptance unknown. Review before sending a new email.", "acceptance_unknown"); }
}
class RetryableEmailFailure extends Error {
    constructor(readonly quotaExceeded = false, readonly category?: string) {
        super(quotaExceeded ? "Email provider daily quota exceeded" : "Email provider temporarily unavailable");
    }
}
class OutboxLeaseLost extends Error {}

function assertAccepted(result: EmailDeliveryResult): void {
    if (result.status === "ACCEPTED") return;
    if (result.disposition === "ambiguous") throw new AmbiguousEmailFailure();
    if (result.disposition === "configuration") {
        throw new PermanentEmailFailure("Email provider configuration or authorization error", result.failureCategory);
    }
    if (result.status === "NOT_SENT" || result.retryable === false) {
        throw new PermanentEmailFailure("Email provider permanently rejected or suppressed the message", result.failureCategory);
    }
    throw new RetryableEmailFailure(result.disposition === "quota", result.failureCategory);
}

const processingOwner = (event: ClaimedEvent) => ({
    id: event.id, status: "PROCESSING" as const, lockToken: event.lockToken,
});
const payloadRecord = (payload: unknown): Prisma.InputJsonObject =>
    typeof payload === "object" && payload !== null && !Array.isArray(payload) ? payload as Prisma.InputJsonObject : {};

async function sendUnderOutboxLease(
    event: ClaimedEvent, key: string, send: () => Promise<EmailDeliveryResult>,
): Promise<EmailDeliveryResult> {
    if (env.EMAIL_PROVIDER !== "ses") return send();
    const before = payloadRecord(event.payload);
    if (before.sesInFlight) throw new AmbiguousEmailFailure();
    const marked = { ...before, sesInFlight: key };
    const now = new Date();
    const leaseMs = Math.max(env.OUTBOX_CLAIM_LEASE_SECONDS * 1000, env.EMAIL_TIMEOUT_MS + 5_000);
    const where = processingOwner(event);
    const guard = await prisma.outboxEvent.updateMany({
        where: { ...where, lockExpiresAt: { gt: now }, payload: { equals: before } },
        data: { payload: marked, lockExpiresAt: new Date(now.getTime() + leaseMs) },
    });
    if (guard.count !== 1) throw new OutboxLeaseLost();
    event.payload = marked;

    const result = await send();
    if (result.status === "ACCEPTED" || result.disposition === "ambiguous") return result;
    const cleared = await prisma.outboxEvent.updateMany({ where, data: { payload: before } });
    if (cleared.count !== 1) throw new OutboxLeaseLost();
    event.payload = before;
    return result;
}

const receiptMetadata = (result: EmailDeliveryResult) => ({
    provider: result.provider,
    ...(result.providerId && { providerId: result.providerId }),
});

const jobLog = (event: ClaimedEvent) => ({ jobId: event.id, eventType: event.eventType, attempt: event.attempts });
const logAcceptance = (event: ClaimedEvent, result: EmailDeliveryResult) => {
    logger.info({ eventName: "email.job.completed", ...jobLog(event), ...receiptMetadata(result) },
        "Email provider accepted outbox message");
};

export const processOutboxEvent = async (event: ClaimedEvent, signal?: AbortSignal): Promise<void> => {
    logger.debug?.({ eventName: "email.job.claimed", ...jobLog(event), provider: env.EMAIL_PROVIDER },
        "Email outbox job claimed");
    try {
        if (payloadRecord(event.payload).sesInFlight === "single") throw new AmbiguousEmailFailure();
        if (event.attempts > env.OUTBOX_MAX_ATTEMPTS) throw new PermanentEmailFailure("Email retry limit exceeded");
        signal?.throwIfAborted();
        if (event.eventType === "ACCOUNT_EMAIL_REQUESTED") {
            await processAccountEmail(event, signal);
            return;
        }
        if (event.eventType === "RECIPIENT_ACTION_COMPLETED") {
            await processRecipientActionEvent(event, signal);
            return;
        }
        if (event.eventType === "ENVELOPE_FINALIZED") {
            await processCompletionEvent(event, signal);
            return;
        }
        if (event.eventType !== "SIGNING_INVITATION_REQUESTED") {
            throw new PermanentEmailFailure("Unsupported outbox event type");
        }
        if (typeof event.payload !== "object" || event.payload === null) {
            throw new PermanentEmailFailure("Outbox payload is missing");
        }
        const payload = event.payload as Record<string, unknown>;
        if (typeof payload.encrypted !== "string") {
            throw new PermanentEmailFailure("Outbox invitation payload is missing encryption");
        }
        const invitation = decryptInvitationPayload<InvitationPayload>(payload.encrypted);
        if (
            invitation.revisionId !== event.aggregateId ||
            invitation.recipientId === ""
        ) {
            throw new PermanentEmailFailure("Outbox invitation payload is inconsistent");
        }

        const eligible = await prisma.$transaction(async (tx) => {
            const envelope = await tx.envelope.findFirst({
                where: {
                    id: event.envelopeId ?? "",
                    currentRevisionId: invitation.revisionId,
                    deletedAt: null,
                },
                select: { status: true, expiresAt: true },
            });
            if (!envelope || ["VOIDED", "EXPIRED", "COMPLETED", "DECLINED"].includes(envelope.status)) {
                return false;
            }
            if (envelope.expiresAt && envelope.expiresAt <= new Date()) {
                return false;
            }
            const recipient = await tx.revisionRecipient.findUnique({
                where: {
                    envelopeRevisionId_recipientId: {
                        envelopeRevisionId: invitation.revisionId,
                        recipientId: invitation.recipientId,
                    },
                },
                select: { status: true, role: true },
            });
            if (
                !recipient ||
                recipient.role === "CC" ||
                !["ELIGIBLE", "INVITED", "VIEWED"].includes(recipient.status)
            ) {
                return false;
            }
            const session = await tx.signingSession.findUnique({
                where: { id: invitation.sessionId },
                select: { revokedAt: true, completedAt: true, expiresAt: true },
            });
            return Boolean(
                session &&
                !session.revokedAt &&
                !session.completedAt &&
                session.expiresAt > new Date()
            );
        });

        if (!eligible) {
            await cleanOutboxEvent(event, "SUPPRESSED");
            return;
        }

        signal?.throwIfAborted();
        const result = await sendUnderOutboxLease(event, "single", () => emailService.sendSigningInvitationEmail(
            invitation.recipientEmail,
            {
                recipientName: invitation.recipientName,
                envelopeTitle: invitation.envelopeTitle,
                envelopeSubject: invitation.envelopeSubject,
                creatorName: invitation.creatorName,
                creatorMessage: invitation.creatorMessage,
                signingLink: invitation.signingLink,
                expiresAt: invitation.expiresAt,
                ...(invitation.variant && { variant: invitation.variant }),
                ...(invitation.approver && { approver: true }),
            },
            invitation.sessionId
        ));

        assertAccepted(result);

        const recorded = await prisma.$transaction(async (tx) => {
            const winner = await tx.outboxEvent.updateMany({
                where: { id: event.id, status: "PROCESSING", lockToken: event.lockToken },
                data: {
                    status: "PROCESSED",
                    processedAt: new Date(),
                    lastError: null,
                    payload: {
                        cleaned: true,
                        revisionId: invitation.revisionId,
                        revisionRecipientId: typeof payload.revisionRecipientId === "string"
                            ? payload.revisionRecipientId
                            : null,
                        recipientId: invitation.recipientId,
                        sessionId: invitation.sessionId,
                        providerAccepted: true,
                        ...receiptMetadata(result),
                        cleanedAt: new Date().toISOString(),
                    },
                },
            });
            if (winner.count !== 1) return false;
            await tx.revisionRecipient.updateMany({
                where: {
                    envelopeRevisionId: invitation.revisionId,
                    recipientId: invitation.recipientId,
                    status: { in: ["ELIGIBLE", "INVITED"] },
                },
                data: { status: "INVITED", invitedAt: new Date() },
            });
            await tx.auditEvent.create({
                data: {
                    envelopeId: event.envelopeId,
                    envelopeRevisionId: invitation.revisionId,
                    actorRecipientId: invitation.recipientId,
                    actorType: "RECIPIENT",
                    eventType: "SIGNING_INVITATION_ACCEPTED",
                    entityType: "RevisionRecipient",
                    entityId: typeof payload.revisionRecipientId === "string"
                        ? payload.revisionRecipientId
                        : undefined,
                    metadata: {
                        sessionId: invitation.sessionId,
                        providerAccepted: true,
                        ...receiptMetadata(result),
                    },
                },
            });
            return true;
        });
        if (recorded) logAcceptance(event, result);
    } catch (error) {
        if (error instanceof OutboxLeaseLost) return;
        await retryOrFailEvent(event, error);
    }
};

async function processAccountEmail(event: ClaimedEvent, signal?: AbortSignal): Promise<void> {
    const payload = event.payload as { encrypted?: unknown } | null;
    if (typeof payload?.encrypted !== "string") throw new PermanentEmailFailure("Missing encrypted account email payload");
    const parsed = accountEmailSchema.safeParse(decryptInvitationPayload(payload.encrypted));
    if (!parsed.success) throw new PermanentEmailFailure("Invalid account email payload");
    const mail = parsed.data;
    const user = await prisma.user.findFirst({
        where: { id: event.aggregateId, status: "ACTIVE" },
        select: { email: true, firstName: true },
    });
    if (!user) return cleanOutboxEvent(event, "SUPPRESSED");
    const send = (deliver: () => Promise<EmailDeliveryResult>) => sendUnderOutboxLease(event, "single", deliver);
    let result: EmailDeliveryResult;
    if (mail.kind === "OTP") {
        const digest = mail.purpose ? accountCodeDigest(mail.purpose, mail.tokenId, mail.code) : hashAuthOtp(mail.tokenId, mail.code);
        const token = await prisma.authSecurityToken.findFirst({ where: {
            id: mail.tokenId, userId: event.aggregateId, consumedAt: null, expiresAt: { gt: new Date() },
            OR: [{ tokenHash: digest }, { tokenHash: { startsWith: digest + "." } }],
            kind: mail.purpose ? accountCodeKind(mail.purpose) : "EMAIL_VERIFICATION",
        }, select: { id: true } });
        if (!token) return cleanOutboxEvent(event, "SUPPRESSED");
        signal?.throwIfAborted();
        result = await send(() => emailService.sendAuthOtpEmail(
            user.email,
            user.firstName,
            mail.code,
            mail.expiresInMinutes,
            mail.tokenId,
            mail.purpose
        ));
    } else if (mail.kind === "VERIFY" || mail.kind === "RESET") {
        const token = await prisma.authSecurityToken.findFirst({ where: {
            id: mail.tokenId, userId: event.aggregateId, consumedAt: null, expiresAt: { gt: new Date() },
            tokenHash: hashInvitationToken(mail.token), kind: mail.kind === "VERIFY" ? "EMAIL_VERIFICATION" : "PASSWORD_RESET",
        }, select: { id: true } });
        if (!token) return cleanOutboxEvent(event, "SUPPRESSED");
        signal?.throwIfAborted();
        result = await send(() => mail.kind === "VERIFY"
            ? emailService.sendVerificationEmail(user.email, user.firstName, mail.token, mail.expiresInMinutes)
            : emailService.sendPasswordResetEmail(user.email, user.firstName, mail.token, mail.expiresInMinutes));
    } else {
        signal?.throwIfAborted();
        if (mail.kind === "LOGIN") result = await send(() => emailService.sendNewLoginEmail(user.email, {
            firstName: user.firstName, loggedInAt: new Date(mail.at), ipAddress: mail.ipAddress, userAgent: mail.userAgent,
        }, event.id));
        else if (mail.kind === "PASSWORD_CHANGED") result = await send(() => emailService.sendPasswordChangedEmail(user.email, user.firstName, event.id, new Date(mail.at)));
        else result = await send(() => emailService.sendWelcomeEmail(user.email, user.firstName, event.id));
    }
    assertAccepted(result);
    const recorded = await prisma.outboxEvent.updateMany({
        where: { id: event.id, status: "PROCESSING", lockToken: event.lockToken },
        data: { status: "PROCESSED", processedAt: new Date(), lockToken: null, lockExpiresAt: null, lastError: null,
            payload: { cleaned: true, providerAccepted: true, ...receiptMetadata(result) } },
    });
    if (recorded.count === 1) logAcceptance(event, result);
}

interface CompletionTarget {
    targetType: "CREATOR" | "RECIPIENT";
    targetId: string;
    revisionRecipientId: string | null;
    recipientRole: string;
    email: string;
    name: string;
}

class CompletionDeliveryError extends Error {
    constructor(
        readonly failedTargets: CompletionTarget[],
        readonly permanent: boolean,
        readonly ambiguous: boolean,
        readonly quotaExceeded: boolean,
        readonly category?: string,
    ) {
        super(ambiguous ? "One or more SES acceptances are unknown. Review before sending a new email."
            : "Completion email delivery failed");
        this.name = "CompletionDeliveryError";
    }
}

const creatorTarget = (creator: { id: string; email: string; firstName: string; lastName: string | null }): CompletionTarget => ({
    targetType: "CREATOR",
    targetId: creator.id,
    revisionRecipientId: null,
    recipientRole: "CREATOR",
    name: [creator.firstName, creator.lastName].filter(Boolean).join(" "),
    email: creator.email,
});

const recipientTarget = (recipient: { id: string; name: string; email: string; role: string }): CompletionTarget => ({
    targetType: "RECIPIENT",
    targetId: recipient.id,
    revisionRecipientId: recipient.id,
    recipientRole: recipient.role,
    name: recipient.name,
    email: recipient.email,
});

const processRecipientActionEvent = async (event: ClaimedEvent, signal?: AbortSignal): Promise<void> => {
    const { revisionRecipientId } = getEventIdentity(event.payload);
    if (!revisionRecipientId || !event.envelopeId) throw new Error("Signing receipt payload is incomplete");
    const recipient = await prisma.revisionRecipient.findFirst({
        where: { id: revisionRecipientId, envelopeId: event.envelopeId, envelopeRevisionId: event.aggregateId,
            status: "COMPLETED", role: { not: "CC" }, revision: { envelope: { deletedAt: null } } },
        select: {
            id: true, name: true, email: true, role: true, completedAt: true,
            revision: { select: { snapshot: true, envelope: { select: { title: true,
                creator: { select: { id: true, email: true, firstName: true, lastName: true } } } } } },
        },
    });
    if (!recipient?.completedAt) return cleanOutboxEvent(event, "SUPPRESSED");
    const revisionTitle = (recipient.revision.snapshot as { title?: string }).title ?? recipient.revision.envelope.title;
    const targets = [recipientTarget(recipient), creatorTarget(recipient.revision.envelope.creator)];
    await deliverToTargets(event, targets, "RECIPIENT_ACTION_EMAIL_ACCEPTED", signal, (target, key) =>
        emailService.sendRecipientActionEmail(target.email, {
            name: target.name,
            signerName: recipient.name,
            documentTitle: revisionTitle,
            action: recipient.role === "APPROVER" ? "approved" : "signed",
            creatorNotice: target.targetType === "CREATOR",
            completedAt: recipient.completedAt!.toISOString(),
        }, `${event.aggregateId}:${recipient.id}:${key}`)
    );
};

const processCompletionEvent = async (event: ClaimedEvent, signal?: AbortSignal): Promise<void> => {
    if (!event.envelopeId) throw new Error("Finalized envelope event is missing its envelope");
    const revision = await prisma.envelopeRevision.findFirst({
        where: { id: event.aggregateId, envelopeId: event.envelopeId, envelope: { deletedAt: null } },
        select: {
            id: true, snapshot: true, revisionNumber: true,
            envelope: { select: { id: true, title: true,
                creator: { select: { id: true, email: true, firstName: true, lastName: true } } } },
            recipients: { select: { id: true, name: true, email: true, role: true, status: true, completedAt: true } },
            finalizationArtifacts: { where: { artifactType: "SIGNED_PDF", asset: { status: "READY", deletedAt: null } },
                select: { publishedAt: true } },
        },
    });
    const publishedAt = revision?.finalizationArtifacts[0]?.publishedAt;
    if (!revision || !publishedAt) return cleanOutboxEvent(event, "SUPPRESSED");
    const revisionTitle = (revision.snapshot as { title?: string }).title ?? revision.envelope.title;
    const completedAt = revision.recipients.reduce<Date | null>((latest, recipient) => {
        if (recipient.role === "CC" || !recipient.completedAt) return latest;
        return !latest || recipient.completedAt > latest ? recipient.completedAt : latest;
    }, null) ?? publishedAt;
    const targets = [creatorTarget(revision.envelope.creator),
        ...revision.recipients.filter((recipient) => recipient.role === "CC" || recipient.status === "COMPLETED").map(recipientTarget),
    ];
    const hasApprovers = revision.recipients.some((recipient) => recipient.role === "APPROVER");
    await deliverToTargets(event, targets, "COMPLETION_EMAIL_ACCEPTED", signal, (target, key) => {
        const access = createCompletionAccessToken({
            envelopeId: revision.envelope.id, revisionId: revision.id, targetType: target.targetType,
            targetId: target.targetId, completedAt: publishedAt,
        });
        const url = new URL("/completed", env.SIGNING_FRONTEND_URL ?? env.CLIENT_URL);
        url.searchParams.set("token", access.token);
        return emailService.sendCompletionEmail(target.email, {
            recipientName: target.name, envelopeTitle: revisionTitle, revisionNumber: revision.revisionNumber,
            completedAt: completedAt.toISOString(), linkExpiresAt: access.expiresAt.toISOString(), completedDocumentLink: url.toString(),
            ...(hasApprovers && { hasApprovers }),
        }, `${revision.id}:${key}`);
    });
};

async function deliverToTargets(
    event: ClaimedEvent,
    targets: CompletionTarget[],
    eventType: "COMPLETION_EMAIL_ACCEPTED" | "RECIPIENT_ACTION_EMAIL_ACCEPTED",
    signal: AbortSignal | undefined,
    send: (target: CompletionTarget, key: string) => Promise<EmailDeliveryResult>,
) {
    const payload = payloadRecord(event.payload);
    const accepted = new Set(Array.isArray(payload.acceptedTargets)
        ? payload.acceptedTargets.filter((key): key is string => typeof key === "string") : []);
    const failedTargets: CompletionTarget[] = [];
    const permanent = new Set(Array.isArray(payload.permanentTargets)
        ? payload.permanentTargets.filter((key): key is string => typeof key === "string") : []);
    const ambiguous = new Set(Array.isArray(payload.ambiguousTargets)
        ? payload.ambiguousTargets.filter((key): key is string => typeof key === "string") : []);
    let hasTransientFailure = false;
    let quotaExceeded = false;
    let failureCategory: string | undefined;
    const where = processingOwner(event);
    const checkpoint = () => ({
        revisionId: event.aggregateId, ...getEventIdentity(payload),
        acceptedTargets: [...accepted], permanentTargets: [...permanent],
        ...(ambiguous.size > 0 && { ambiguousTargets: [...ambiguous] }),
    });
    const persistCheckpoint = async () => {
        const next = checkpoint();
        const saved = await prisma.outboxEvent.updateMany({ where, data: { payload: next } });
        if (saved.count !== 1) throw new OutboxLeaseLost();
        event.payload = next;
    };
    if (typeof payload.sesInFlight === "string") {
        ambiguous.add(payload.sesInFlight);
        await persistCheckpoint();
    }
    for (const target of targets) {
        const key = `${target.targetType}:${target.targetId}`;
        if (accepted.has(key)) continue;
        if (permanent.has(key) || ambiguous.has(key)) {
            failedTargets.push(target);
            continue;
        }
        signal?.throwIfAborted();
        // Keep the lease valid across a large recipient list and confirm this worker still owns the event.
        const lease = await prisma.outboxEvent.updateMany({
            where: { ...where, lockExpiresAt: { gt: new Date() } },
            data: { lockExpiresAt: new Date(Date.now() + env.OUTBOX_CLAIM_LEASE_SECONDS * 1000) },
        });
        if (lease.count !== 1) return;
        const result = await sendUnderOutboxLease(event, key, () => send(target, key));
        if (result.status !== "ACCEPTED") {
            failedTargets.push(target);
            failureCategory ??= result.failureCategory;
            if (result.disposition === "ambiguous") {
                ambiguous.add(key);
                await persistCheckpoint();
            } else if (result.disposition === "configuration") {
                assertAccepted(result);
            } else if (result.status === "NOT_SENT" || result.retryable === false) {
                permanent.add(key);
                await persistCheckpoint();
            } else {
                hasTransientFailure = true;
                if (result.provider === "ses") {
                    quotaExceeded = result.disposition === "quota";
                    break;
                }
            }
            continue;
        }
        accepted.add(key);
        const next = checkpoint();
        const recorded = await prisma.$transaction(async (tx) => {
            const winner = await tx.outboxEvent.updateMany({ where, data: { payload: next } });
            if (winner.count !== 1) return false;
            await tx.auditEvent.create({ data: {
                envelopeId: event.envelopeId, envelopeRevisionId: event.aggregateId, actorType: "SYSTEM",
                eventType, entityType: target.revisionRecipientId ? "RevisionRecipient" : "EnvelopeRevision",
                entityId: target.revisionRecipientId ?? event.aggregateId,
                metadata: { ...receiptMetadata(result), recipientRole: target.recipientRole,
                    ...(eventType === "RECIPIENT_ACTION_EMAIL_ACCEPTED" && { actionRecipientId: getEventIdentity(payload).revisionRecipientId }) },
            } });
            return true;
        });
        if (!recorded) return;
        event.payload = next;
        logAcceptance(event, result);
    }
    if (failedTargets.length || ambiguous.size) {
        throw new CompletionDeliveryError(failedTargets, !hasTransientFailure, ambiguous.size > 0, quotaExceeded,
            ambiguous.size > 0 ? "acceptance_unknown" : failureCategory);
    }
    await prisma.outboxEvent.updateMany({
        where,
        data: { status: "PROCESSED", processedAt: new Date(), lockToken: null, lockExpiresAt: null, lastError: null,
            payload: { cleaned: true, revisionId: event.aggregateId, recipientCount: accepted.size, ...getEventIdentity(payload) } },
    });
}

const cleanOutboxEvent = async (
    event: ClaimedEvent,
    reason: "SUPPRESSED"
): Promise<void> => {
    const identity = getEventIdentity(event.payload);
    const recorded = await prisma.outboxEvent.updateMany({
        where: { id: event.id, status: "PROCESSING", lockToken: event.lockToken },
        data: {
            status: "PROCESSED",
            processedAt: new Date(),
            lastError: reason,
            payload: {
                cleaned: true,
                reason,
                revisionRecipientId: identity.revisionRecipientId,
                recipientId: identity.recipientId,
                sessionId: identity.sessionId,
                cleanedAt: new Date().toISOString(),
            },
        },
    });
    if (recorded.count === 1) logger.info(jobLog(event), "Email outbox job skipped because it is no longer eligible");
};

const retryOrFailEvent = async (event: ClaimedEvent, error: unknown): Promise<void> => {
    const payload = payloadRecord(event.payload);
    const possibleAcceptance = typeof payload.sesInFlight === "string";
    const category = possibleAcceptance ? "acceptance_unknown"
        : (error instanceof PermanentEmailFailure || error instanceof RetryableEmailFailure || error instanceof CompletionDeliveryError)
            ? error.category : undefined;
    const message = possibleAcceptance
        ? new AmbiguousEmailFailure().message
        : error instanceof PermanentEmailFailure || error instanceof RetryableEmailFailure || error instanceof CompletionDeliveryError
            ? error.message : "Outbox delivery failed";
    const attempts = event.attempts;
    const terminal = attempts >= env.OUTBOX_MAX_ATTEMPTS || payload.sesInFlight === "single" || error instanceof PermanentEmailFailure ||
        (error instanceof CompletionDeliveryError && error.permanent);
    if (terminal) {
        const identity = getEventIdentity(event.payload);
        const recorded = await prisma.$transaction(async (tx) => {
            const now = new Date();
            const updated = await tx.outboxEvent.updateMany({
                where: { id: event.id, status: "PROCESSING", lockToken: event.lockToken },
                data: {
                    status: "FAILED",
                    processedAt: now,
                    lockToken: null,
                    lockExpiresAt: null,
                    lastError: message.slice(0, 10_000),
                    payload: {
                        cleaned: true,
                        terminal: true,
                        ...(category && { failureCategory: category }),
                        revisionRecipientId: identity.revisionRecipientId,
                        recipientId: identity.recipientId,
                        sessionId: identity.sessionId,
                        ...(possibleAcceptance && { sesInFlight: payload.sesInFlight }),
                        ...(Array.isArray(payload.ambiguousTargets) && { ambiguousTargets: payload.ambiguousTargets }),
                        cleanedAt: now.toISOString(),
                    },
                },
            });
            if (updated.count !== 1) return false;
            if (!event.envelopeId) return true;
            const revision = await tx.envelopeRevision.findFirst({
                where: { id: event.aggregateId, envelopeId: event.envelopeId },
                select: { id: true },
            });
            if (!revision) return true;
            if (event.eventType === "ENVELOPE_FINALIZED" || event.eventType === "RECIPIENT_ACTION_COMPLETED") {
                const eventType = event.eventType === "ENVELOPE_FINALIZED" ? "COMPLETION_EMAIL_FAILED" : "RECIPIENT_ACTION_EMAIL_FAILED";
                const failedTargets = error instanceof CompletionDeliveryError
                    ? error.failedTargets
                    : [];
                const completionFailures = failedTargets.map((target) => ({
                    envelopeId: event.envelopeId!,
                    envelopeRevisionId: revision.id,
                    actorType: "SYSTEM" as const,
                    eventType,
                    entityType: target.revisionRecipientId ? "RevisionRecipient" : "EnvelopeRevision",
                    entityId: target.revisionRecipientId ?? revision.id,
                    metadata: {
                        attempts,
                        recipientRole: target.recipientRole,
                    },
                }));
                if (completionFailures.length > 0) {
                    await tx.auditEvent.createMany({ data: completionFailures });
                } else {
                    await tx.auditEvent.create({
                        data: {
                            envelopeId: event.envelopeId,
                            envelopeRevisionId: revision.id,
                            actorType: "SYSTEM",
                            eventType,
                            entityType: "EnvelopeRevision",
                            entityId: revision.id,
                            metadata: { attempts },
                        },
                    });
                }
            } else {
                await tx.auditEvent.create({
                    data: {
                        envelopeId: event.envelopeId,
                        envelopeRevisionId: revision.id,
                        actorType: "SYSTEM",
                        eventType: "SIGNING_INVITATION_FAILED",
                        entityType: identity.revisionRecipientId ? "RevisionRecipient" : "EnvelopeRevision",
                        entityId: identity.revisionRecipientId ?? revision.id,
                        metadata: { attempts },
                    },
                });
            }
            return true;
        });
        if (recorded) logger.warn({
            eventName: category === "acceptance_unknown" ? "email.acceptance_unknown" : "email.permanent_failure",
            ...jobLog(event), category: category ?? "outbox_failure", retryable: false,
        }, "Email outbox job failed");
        return;
    }
    const dailyQuota = (error instanceof RetryableEmailFailure || error instanceof CompletionDeliveryError) && error.quotaExceeded;
    const base = dailyQuota ? 3_600_000 : Math.min(3_600_000, 1000 * 2 ** Math.max(0, attempts - 1));
    const jitter = Math.floor(Math.random() * Math.min(30_000, base * 0.25));
    const availableAt = new Date(Date.now() + base + jitter);
    const recorded = await prisma.outboxEvent.updateMany({
        where: { id: event.id, status: "PROCESSING", lockToken: event.lockToken },
        data: {
            status: "PENDING",
            availableAt,
            lockedAt: null,
            lockExpiresAt: null,
            lockToken: null,
            lastError: message.slice(0, 10_000),
        },
    });
    if (recorded.count === 1) logger.warn({
        eventName: "email.retry.scheduled", ...jobLog(event), category: category ?? "outbox_failure",
        retryable: true, retryAt: availableAt.toISOString(),
    }, "Email outbox job scheduled for retry");
};

const getEventIdentity = (payload: unknown): {
    revisionRecipientId: string | null;
    recipientId: string | null;
    sessionId: string | null;
} => {
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
        return { revisionRecipientId: null, recipientId: null, sessionId: null };
    }
    const record = payload as Record<string, unknown>;
    return {
        revisionRecipientId: typeof record.revisionRecipientId === "string"
            ? record.revisionRecipientId
            : null,
        recipientId: typeof record.recipientId === "string" ? record.recipientId : null,
        sessionId: typeof record.sessionId === "string" ? record.sessionId : null,
    };
};

export const runOutboxWorkerOnce = async (): Promise<number> => {
    const batch = await claimOutboxBatch(Math.min(env.OUTBOX_WORKER_BATCH_SIZE, env.OUTBOX_WORKER_CONCURRENT));
    await Promise.all(batch.map((event) => processOutboxEvent(event)));
    await revisionService.expireDueEnvelopes(env.OUTBOX_WORKER_BATCH_SIZE);
    return batch.length;
};

let shouldStopWatching = false;
const workerMain = async (): Promise<void> => {
    try {
        const watch = process.argv.includes("--watch");
        logger.info({ eventName: "email.worker.started", ...emailRuntimeSummary(), watch }, "Outbox worker started");
        process.once("SIGINT", () => { shouldStopWatching = true; });
        process.once("SIGTERM", () => { shouldStopWatching = true; });
        do {
            const processed = await runOutboxWorkerOnce();
            if (!watch || processed > 0) logger.info({ processed }, "Outbox worker batch completed");
            if (watch && processed === 0 && !shouldStopWatching) {
                await new Promise((resolve) => setTimeout(resolve, 2_000));
            }
        } while (watch && !shouldStopWatching);
    } finally {
        await disconnectDatabase();
    }
};

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/src/workers/outbox.worker.ts")) {
    workerMain().catch((error) => {
        logger.error({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Outbox worker failed");
        process.exitCode = 1;
    });
}
