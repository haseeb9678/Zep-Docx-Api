import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    email: { sendCompletionEmail: vi.fn(), sendRecipientActionEmail: vi.fn(), sendVerificationEmail: vi.fn() },
    env: {
        INVITATION_ENCRYPTION_KEY: "a".repeat(64),
        CLIENT_URL: "https://app.example.test",
        OUTBOX_MAX_ATTEMPTS: 3,
        OUTBOX_CLAIM_LEASE_SECONDS: 120,
    },
    tx: {
        outboxEvent: { updateMany: vi.fn() },
        auditEvent: { create: vi.fn() },
    },
    prisma: {
        $transaction: vi.fn(),
        envelopeRevision: { findFirst: vi.fn() },
        user: { findFirst: vi.fn() },
        authSecurityToken: { findFirst: vi.fn() },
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
}));
vi.mock("../modules/revisions/revision.service.js", () => ({
    revisionService: { expireDueEnvelopes: vi.fn() },
}));

import { verifyCompletionAccessToken } from "../modules/finalization/completion-link.js";
import { processOutboxEvent } from "./outbox.worker.js";
import { encryptInvitationPayload } from "../common/security/invitation-crypto.js";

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

describe("queued verification email", () => {
    it("keeps the token encrypted, rechecks token eligibility and records provider acceptance", async () => {
        const token = "test-verification-token";
        const encrypted = encryptInvitationPayload({ kind: "VERIFY", token, tokenId: signerId, expiresInMinutes: 30 });
        expect(encrypted).not.toContain(token);
        mocks.prisma.user.findFirst.mockResolvedValue({ email: "fixture@example.test", firstName: "Fixture" });
        mocks.prisma.authSecurityToken.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: signerId });
        mocks.email.sendVerificationEmail.mockResolvedValue({ status: "ACCEPTED", provider: "fixture" });
        const queued = { ...event(), eventType: "ACCOUNT_EMAIL_REQUESTED", aggregateId: creatorId, envelopeId: null, payload: { encrypted } };
        await processOutboxEvent(queued);
        expect(mocks.email.sendVerificationEmail).not.toHaveBeenCalled();
        await processOutboxEvent(queued);
        expect(mocks.email.sendVerificationEmail).toHaveBeenCalledExactlyOnceWith("fixture@example.test", "Fixture", token, 30);
        expect(mocks.prisma.outboxEvent.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: "PROCESSED", payload: { cleaned: true, providerAccepted: true } }),
        }));
    });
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
