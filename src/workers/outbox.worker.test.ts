import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    email: {
        sendCompletionEmail: vi.fn(), sendRecipientActionEmail: vi.fn(),
        sendSigningInvitationEmail: vi.fn(),
    },
    env: {
        INVITATION_ENCRYPTION_KEY: "a".repeat(64),
        NODE_ENV: "test",
        CLIENT_URL: "https://app.example.test",
        SIGNING_FRONTEND_URL: undefined as string | undefined,
        OUTBOX_MAX_ATTEMPTS: 3,
        OUTBOX_CLAIM_LEASE_SECONDS: 120,
        OUTBOX_WORKER_BATCH_SIZE: 20,
        JOB_EXECUTION_BUDGET_SECONDS: 60,
        EMAIL_PROVIDER: "console",
        EMAIL_TIMEOUT_MS: 10_000,
        LOCAL_DOCUMENT_EMAIL_RECIPIENTS: "",
    },
    tx: {
        $queryRaw: vi.fn(),
        outboxEvent: { updateMany: vi.fn() },
        auditEvent: { create: vi.fn(), createMany: vi.fn() },
        envelopeRevision: { findFirst: vi.fn() },
        envelope: { findFirst: vi.fn() },
        revisionRecipient: { findUnique: vi.fn(), updateMany: vi.fn() },
        signingSession: { findUnique: vi.fn() },
    },
    prisma: {
        $transaction: vi.fn(),
        auditEvent: { findFirst: vi.fn() },
        envelopeRevision: { findFirst: vi.fn() },
        revisionRecipient: { findFirst: vi.fn() },
        outboxEvent: { updateMany: vi.fn() },
    },
}));

vi.mock("../config/env.js", () => ({ env: mocks.env }));
vi.mock("../config/logger.js", () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../infrastructure/database/prisma.js", () => ({
    prisma: mocks.prisma,
    disconnectDatabase: vi.fn(),
}));
vi.mock("../infrastructure/email/email.service.js", () => ({
    emailService: mocks.email,
    emailProvider: null,
    createEmailService: vi.fn(() => mocks.email),
}));
vi.mock("../modules/revisions/revision.service.js", () => ({
    revisionService: { expireDueEnvelopes: vi.fn() },
}));
vi.mock("./pdf.worker.js", () => ({ claimPdfJobBatch: vi.fn(), processPdfJob: vi.fn() }));

import { verifyCompletionAccessToken } from "../modules/finalization/completion-link.js";
import { claimOutboxBatch, processOutboxEvent } from "./outbox.worker.js";
import { documentEmailTarget, requireDocumentEmailReady } from "../modules/revisions/local-document-email.js";
import { encryptInvitationPayload } from "../common/security/invitation-crypto.js";
import { logger } from "../config/logger.js";

const envelopeId = "15bd59b8-e132-4636-9558-1fa893b14044";
const revisionId = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const creatorId = "d27f61a5-9091-4596-9d02-f7dd7728a9e3";
const signerId = "54c1a21a-fb4b-499f-88c7-cbfe79cf3135";
const ccId = "e9fa2140-64c1-4519-b84a-77c1fe1421f9";

const finalizedEnvelope = () => ({
    id: envelopeId,
    title: "Service agreement",
    completedAt: new Date(Date.now() - 60_000),
    creator: {
        id: creatorId,
        email: "creator@example.test",
        firstName: "Ada",
        lastName: "Lovelace",
    },
    currentRevision: {
        id: revisionId,
        revisionNumber: 2,
        recipients: [
            {
                id: signerId,
                name: "Grace Hopper",
                email: "signer@example.test",
                role: "SIGNER",
                status: "COMPLETED",
            },
            {
                id: ccId,
                name: "Lin Chen",
                email: "cc@example.test",
                role: "CC",
                status: "INVITED",
            },
            {
                id: "72a8224d-6a1a-4714-a24f-622582f39d86",
                name: "Pending Signer",
                email: "pending@example.test",
                role: "SIGNER",
                status: "INVITED",
            },
        ],
    },
});

const event = (attempts = 1, payload: unknown = { envelopeId, revisionId }) => ({
    id: "3425a915-d738-46c3-85e9-b576772489f1",
    eventType: "ENVELOPE_FINALIZED",
    envelopeId,
    aggregateId: revisionId,
    payload: payload as { envelopeId: string; revisionId: string },
    attempts,
    lockToken: "c04e22e3-7c5c-4c26-830b-5ba85ce36e01",
});

describe("completion outbox delivery", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.prisma.$transaction.mockImplementation(
            (operation: (tx: typeof mocks.tx) => unknown) => operation(mocks.tx),
        );
        const envelope = finalizedEnvelope();
        mocks.prisma.envelopeRevision.findFirst.mockResolvedValue({
            ...envelope.currentRevision, envelope, snapshot: { title: envelope.title },
            finalizationArtifacts: [{ publishedAt: envelope.completedAt }],
        });
        mocks.prisma.revisionRecipient.findFirst.mockResolvedValue({
            ...envelope.currentRevision.recipients[0],
            completedAt: envelope.completedAt,
            revision: { envelope, snapshot: { title: envelope.title } },
        });
        mocks.tx.outboxEvent.updateMany.mockResolvedValue({ count: 1 });
        mocks.prisma.outboxEvent.updateMany.mockResolvedValue({ count: 1 });
        mocks.email.sendRecipientActionEmail.mockResolvedValue({ status: "ACCEPTED", provider: "test" });
        mocks.email.sendCompletionEmail.mockResolvedValue({
            status: "ACCEPTED",
            provider: "test",
        });
    });

    it("notifies only the creator, completed signers, and CCs with target-scoped access links", async () => {
        await processOutboxEvent(event());

        expect(mocks.email.sendCompletionEmail.mock.calls.map(([email]) => email)).toEqual([
            "creator@example.test",
            "signer@example.test",
            "cc@example.test",
        ]);
        for (const [, input] of mocks.email.sendCompletionEmail.mock.calls) {
            const access = new URL(input.completedDocumentLink).searchParams.get("token");
            expect(access).toBeTruthy();
        }
        const claims = mocks.email.sendCompletionEmail.mock.calls.map(([, input]) => {
            const token = new URL(input.completedDocumentLink).searchParams.get("token");
            return verifyCompletionAccessToken(token);
        });
        expect(claims.map(({ targetType, targetId }) => [targetType, targetId])).toEqual([
            ["CREATOR", creatorId],
            ["RECIPIENT", signerId],
            ["RECIPIENT", ccId],
        ]);
        expect(mocks.prisma.outboxEvent.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ status: "PROCESSED" }) }),
        );
        expect(mocks.tx.auditEvent.create).toHaveBeenCalledWith({
            select: { id: true },
            data: expect.objectContaining({ eventType: "COMPLETION_EMAIL_ACCEPTED", entityId: signerId }),
        });
    });

    it("retries partial delivery with stable per-target idempotency seeds", async () => {
        mocks.email.sendCompletionEmail
            .mockResolvedValueOnce({ status: "ACCEPTED", provider: "test" })
            .mockResolvedValueOnce({ status: "FAILED", provider: "test" })
            .mockResolvedValueOnce({ status: "ACCEPTED", provider: "test" })
            .mockResolvedValue({ status: "ACCEPTED", provider: "test" });

        await processOutboxEvent(event(1));
        expect(mocks.prisma.outboxEvent.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ status: "PENDING" }) }),
        );
        const recordedPayload = mocks.tx.outboxEvent.updateMany.mock.calls.at(-1)?.[0].data.payload;
        expect(recordedPayload.acceptedTargets).toEqual([`CREATOR:${creatorId}`, `RECIPIENT:${ccId}`]);

        await processOutboxEvent(event(2, recordedPayload));
        const seeds = mocks.email.sendCompletionEmail.mock.calls.map(([, , seed]) => seed);
        expect(seeds).toHaveLength(4);
        expect(seeds[1]).toBe(seeds[3]);
        expect(mocks.prisma.outboxEvent.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ status: "PROCESSED" }) }),
        );
    });

    it("sends the signer a receipt and the creator an immediate update independently of finalization", async () => {
        await processOutboxEvent({
            ...event(1, { revisionRecipientId: signerId }), eventType: "RECIPIENT_ACTION_COMPLETED",
        });
        expect(mocks.email.sendCompletionEmail).not.toHaveBeenCalled();
        expect(mocks.email.sendRecipientActionEmail.mock.calls.map(([address, receipt]) => [address, receipt.creatorNotice, receipt.action])).toEqual([
            ["signer@example.test", false, "signed"],
            ["creator@example.test", true, "signed"],
        ]);
    });
});

describe("SES worker safeguards", () => {
    const invitationJob = () => ({
        ...event(), eventType: "SIGNING_INVITATION_REQUESTED",
        payload: { encrypted: encryptInvitationPayload({
            revisionId, recipientId: signerId, sessionId: ccId, recipientName: "Fixture Signer",
            recipientEmail: "signer@example.test", envelopeTitle: "Fixture agreement",
            envelopeSubject: "Fixture invitation", signingLink: "https://app.example.test/sign/synthetic-token",
        }) },
    });
    const accepted = { status: "ACCEPTED", provider: "ses", providerId: "ses-fixture-id" };
    beforeEach(() => {
        vi.resetAllMocks();
        mocks.env.EMAIL_PROVIDER = "ses";
        mocks.prisma.$transaction.mockImplementation((operation: (tx: typeof mocks.tx) => unknown) => operation(mocks.tx));
        mocks.tx.outboxEvent.updateMany.mockResolvedValue({ count: 1 });
        mocks.prisma.outboxEvent.updateMany.mockResolvedValue({ count: 1 });
        mocks.email.sendSigningInvitationEmail.mockResolvedValue(accepted);
        mocks.tx.envelope.findFirst.mockResolvedValue({ status: "SENT", expiresAt: null });
        mocks.tx.revisionRecipient.findUnique.mockResolvedValue({ status: "ELIGIBLE", role: "SIGNER" });
        mocks.tx.signingSession.findUnique.mockResolvedValue({ expiresAt: new Date(Date.now() + 60_000), revokedAt: null, completedAt: null });
    });

    it.each([undefined, "sequential", "reminder"] as const)("passes invitation variant %s and stores its SES receipt", async (variant) => {
        mocks.tx.envelope.findFirst.mockResolvedValue({ status: "SENT", expiresAt: null });
        mocks.tx.revisionRecipient.findUnique.mockResolvedValue({ status: "ELIGIBLE", role: "SIGNER" });
        mocks.tx.signingSession.findUnique.mockResolvedValue({
            expiresAt: new Date(Date.now() + 60_000), revokedAt: null, completedAt: null,
        });
        mocks.email.sendSigningInvitationEmail.mockResolvedValue(accepted);
        await processOutboxEvent({
            ...event(), eventType: "SIGNING_INVITATION_REQUESTED",
            payload: { encrypted: encryptInvitationPayload({
                revisionId, recipientId: signerId, sessionId: ccId, recipientName: "Fixture Signer",
                recipientEmail: "signer@example.test", envelopeTitle: "Fixture agreement",
                envelopeSubject: "Fixture invitation", signingLink: "https://app.example.test/sign/synthetic",
                ...(variant && { variant }),
            }) },
        });
        expect(mocks.email.sendSigningInvitationEmail).toHaveBeenCalledOnce();
        expect(mocks.email.sendSigningInvitationEmail.mock.calls[0][1].variant).toBe(variant);
        expect(mocks.tx.auditEvent.create).toHaveBeenCalledWith({ select: { id: true }, data: expect.objectContaining({
            eventType: "SIGNING_INVITATION_ACCEPTED", metadata: expect.objectContaining({ providerId: "ses-fixture-id" }),
        }) });
    });

    it("suppresses document email in production with no public signing origin", async () => {
        mocks.env.NODE_ENV = "production";
        try {
            await processOutboxEvent(invitationJob());
            expect(mocks.email.sendSigningInvitationEmail).not.toHaveBeenCalled();
            expect(mocks.tx.auditEvent.create).not.toHaveBeenCalled();
            expect(mocks.prisma.outboxEvent.updateMany).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
                data: expect.objectContaining({ status: "PROCESSED", lastError: "FRONTEND_UNAVAILABLE", lockToken: null }),
            }));
        } finally {
            mocks.env.NODE_ENV = "test";
        }
    });

    it("does not deliver a development-authorized job from a production worker", async () => {
        mocks.env.NODE_ENV = "production";
        mocks.env.CLIENT_URL = "https://sign.example.com";
        mocks.prisma.auditEvent.findFirst.mockResolvedValue({ id: "local-authorization" });
        try {
            await processOutboxEvent(invitationJob());
            expect(mocks.email.sendSigningInvitationEmail).not.toHaveBeenCalled();
            expect(mocks.prisma.outboxEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({ status: "PROCESSED", lastError: "FRONTEND_UNAVAILABLE" }),
            }));
        } finally {
            mocks.env.NODE_ENV = "test";
            mocks.env.CLIENT_URL = "https://app.example.test";
        }
    });

    it.each(["", "authorized@example.test"])("delivers to the envelope recipient with local allowlist %j", async (allowlist) => {
        mocks.env.NODE_ENV = "development";
        mocks.env.CLIENT_URL = "http://127.0.0.1:4310";
        mocks.env.LOCAL_DOCUMENT_EMAIL_RECIPIENTS = allowlist;
        try {
            mocks.prisma.auditEvent.findFirst.mockResolvedValue({ id: "local-authorization" });
            mocks.tx.revisionRecipient.findUnique.mockResolvedValue({
                status: "ELIGIBLE", role: "SIGNER", email: "authorized@example.test",
            });
            const job = {
                ...event(), eventType: "SIGNING_INVITATION_REQUESTED",
                payload: { encrypted: encryptInvitationPayload({
                    revisionId, recipientId: signerId, sessionId: ccId, recipientName: "Fixture Signer",
                    recipientEmail: "authorized@example.test", envelopeTitle: "Fixture agreement",
                    envelopeSubject: "Fixture invitation", signingLink: "http://127.0.0.1:4310/sign/local-token",
                }) },
            };
            await processOutboxEvent(job);
            expect(mocks.email.sendSigningInvitationEmail).toHaveBeenCalledOnce();
        } finally {
            mocks.env.NODE_ENV = "test";
            mocks.env.CLIENT_URL = "https://app.example.test";
            mocks.env.LOCAL_DOCUMENT_EMAIL_RECIPIENTS = "";
        }
    });

    it("requires a public signing origin for local SES and scopes local claims to that origin", async () => {
        mocks.env.NODE_ENV = "development";
        mocks.env.EMAIL_PROVIDER = "ses";
        mocks.env.SIGNING_FRONTEND_URL = "http://localhost:4200";
        try {
            expect(requireDocumentEmailReady).toThrow("public HTTPS frontend");
            mocks.env.SIGNING_FRONTEND_URL = "https://sign.example.com";
            expect(requireDocumentEmailReady).not.toThrow();
            expect(documentEmailTarget()).toEqual({
                aggregateType: "DevelopmentEnvelopeRevision",
                payload: { deliveryOrigin: "https://sign.example.com" },
            });
            await claimOutboxBatch(1);
            const claim = mocks.tx.$queryRaw.mock.calls.at(-1);
            expect(claim?.slice(1, 4)).toEqual([
                "DevelopmentEnvelopeRevision", "https://sign.example.com", "https://sign.example.com",
            ]);
        } finally {
            mocks.env.NODE_ENV = "test";
            mocks.env.EMAIL_PROVIDER = "console";
            mocks.env.SIGNING_FRONTEND_URL = undefined;
        }
    });

    it("rejects local signing links for recipients outside the explicit allowlist", async () => {
        mocks.env.NODE_ENV = "development";
        mocks.env.CLIENT_URL = "http://127.0.0.1:4310";
        mocks.env.LOCAL_DOCUMENT_EMAIL_RECIPIENTS = "authorized@example.test";
        try {
            mocks.prisma.auditEvent.findFirst.mockResolvedValue({ id: "local-authorization" });
            await processOutboxEvent({
                ...event(), eventType: "SIGNING_INVITATION_REQUESTED",
                payload: { encrypted: encryptInvitationPayload({
                    revisionId, recipientId: signerId, sessionId: ccId, recipientName: "Fixture Signer",
                    recipientEmail: "other@example.test", envelopeTitle: "Fixture agreement",
                    envelopeSubject: "Fixture invitation", signingLink: "http://127.0.0.1:4310/sign/local-token",
                }) },
            });
            expect(mocks.email.sendSigningInvitationEmail).not.toHaveBeenCalled();
        } finally {
            mocks.env.NODE_ENV = "test";
            mocks.env.CLIENT_URL = "https://app.example.test";
            mocks.env.LOCAL_DOCUMENT_EMAIL_RECIPIENTS = "";
        }
    });

    it("suppresses a duplicate before calling SES if its conditional send claim loses", async () => {
        const job = invitationJob();
        mocks.prisma.outboxEvent.updateMany.mockResolvedValueOnce({ count: 0 });
        await processOutboxEvent(job);
        expect(mocks.email.sendSigningInvitationEmail).not.toHaveBeenCalled();
        expect(mocks.prisma.outboxEvent.updateMany).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            where: expect.objectContaining({ lockToken: job.lockToken, payload: { equals: job.payload } }),
        }));
    });

    it("marks unknown acceptance without resending a reclaimed job with a persisted send marker", async () => {
        const job = invitationJob();
        mocks.email.sendSigningInvitationEmail.mockResolvedValue({
            status: "FAILED", provider: "ses", disposition: "ambiguous", retryable: false,
        });
        await processOutboxEvent(job);
        await processOutboxEvent({ ...job, attempts: 2, lockToken: "new-worker" });
        expect(mocks.email.sendSigningInvitationEmail).toHaveBeenCalledTimes(1);
        expect(mocks.tx.outboxEvent.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                status: "FAILED", lastError: expect.stringContaining("acceptance unknown"),
                payload: expect.objectContaining({ cleaned: true, sesInFlight: "single" }),
            }),
        }));
    });

    it("records and logs the safe failure category after the job is marked failed", async () => {
        const job = invitationJob();
        mocks.email.sendSigningInvitationEmail.mockResolvedValue({
            status: "FAILED", provider: "ses", disposition: "configuration",
            retryable: false, failureCategory: "aws_access_denied",
        });
        await processOutboxEvent(job);
        expect(mocks.tx.outboxEvent.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                status: "FAILED", payload: expect.objectContaining({ failureCategory: "aws_access_denied" }),
            }),
        }));
        expect(logger.warn).toHaveBeenCalledWith({
            eventName: "email.permanent_failure",
            jobId: job.id, eventType: job.eventType, attempt: 1, category: "aws_access_denied", retryable: false,
        }, "Email outbox job failed");
        expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toMatch(/synthetic-token|fixture@example.test/);
    });

    it.each([["throttled", 1_000], ["quota", 3_600_000]])("reschedules %s with bounded backoff and releases its send marker", async (disposition, delay) => {
        mocks.email.sendSigningInvitationEmail.mockResolvedValue({ status: "FAILED", provider: "ses", disposition });
        const job = invitationJob();
        const before = Date.now();
        const original = job.payload;
        await processOutboxEvent(job);
        const release = mocks.prisma.outboxEvent.updateMany.mock.calls.at(-1)?.[0].data;
        expect(release.status).toBe("PENDING");
        expect(release.availableAt.getTime()).toBeGreaterThanOrEqual(before + delay);
        expect(release.availableAt.getTime()).toBeLessThanOrEqual(Date.now() + delay + Math.min(30_000, delay / 4));
        expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({
            jobId: job.id, retryable: true, retryAt: release.availableAt.toISOString(),
        }), "Email outbox job scheduled for retry");
        expect(job.payload).toEqual(original);
        await processOutboxEvent({ ...job, attempts: mocks.env.OUTBOX_MAX_ATTEMPTS });
        expect(mocks.tx.outboxEvent.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: "FAILED" }),
        }));
    });

    it("skips an uncertain fan-out target and preserves delivery for its remaining recipients", async () => {
        const envelope = finalizedEnvelope();
        mocks.prisma.envelopeRevision.findFirst.mockResolvedValue({
            ...envelope.currentRevision, envelope, snapshot: { title: envelope.title },
            finalizationArtifacts: [{ publishedAt: envelope.completedAt }],
        });
        mocks.tx.envelopeRevision.findFirst.mockResolvedValue({ id: revisionId });
        mocks.email.sendCompletionEmail.mockResolvedValue(accepted);
        const unknownTarget = `RECIPIENT:${signerId}`;
        await processOutboxEvent(event(2, {
            revisionId, acceptedTargets: [`CREATOR:${creatorId}`], sesInFlight: unknownTarget,
        }));
        expect(mocks.email.sendCompletionEmail.mock.calls.map(([to]) => to)).toEqual(["cc@example.test"]);
        expect(mocks.tx.outboxEvent.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                status: "FAILED", payload: expect.objectContaining({ ambiguousTargets: [unknownTarget] }),
            }),
        }));
    });
});
