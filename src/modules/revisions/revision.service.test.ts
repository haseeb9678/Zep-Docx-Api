import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    executeIdempotentOperation: vi.fn(),
    prisma: {
        envelopeRevision: { findFirst: vi.fn() },
        fieldValue: { findMany: vi.fn() },
        auditEvent: { findMany: vi.fn() },
    },
    getStorageProvider: vi.fn(),
}));

vi.mock("../../common/idempotency/idempotency.service.js", () => ({
    executeIdempotentOperation: mocks.executeIdempotentOperation,
}));
vi.mock("../../infrastructure/database/prisma.js", () => ({
    prisma: mocks.prisma,
}));
vi.mock("../../infrastructure/storage/storage.service.js", () => ({
    getStorageProvider: mocks.getStorageProvider,
}));
vi.mock("../signing/signing-asset.service.js", () => ({
    getRecipientAssetPrefix: (revisionRecipientId: string) =>
        `assets/signing-recipients/${revisionRecipientId}/sessions/`,
}));

import { createInvitationSession, revisionService } from "./revision.service.js";
import { env } from "../../config/env.js";

const ownerId = "15bd59b8-e132-4636-9558-1fa893b14044";
const envelopeId = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const revisionId = "c57d2be2-51d9-4d27-99e9-c7f6ce4363ec";
const recipientId = "f5f8ec79-85d0-41fc-9527-71a5d6cd8758";
const revisionRecipientId = "ecff0718-5cc8-4490-a866-7718ce613c72";
const issuedSourceId = "06e9a494-c53b-43cc-a452-ecc20b41bccb";

describe("envelope issuance", () => {
    const input = { envelopeId, expectedConfigurationVersion: 2 };

    it("blocks new invitation writes while document email is unavailable", async () => {
        const prior = env.DOCUMENT_EMAIL_READY;
        const lock = vi.fn();
        env.DOCUMENT_EMAIL_READY = false;
        try {
            for (const invoke of [
                () => revisionService.sendEnvelope(ownerId, input, "send-envelope-test"),
                () => revisionService.reissueEnvelope(ownerId, {
                    ...input, expectedCurrentRevisionId: revisionId, reason: "Change requested", confirmReissue: true,
                }, "reissue-envelope-test"),
                () => revisionService.resendInvitation(ownerId, envelopeId, recipientId, "resend-invitation-test"),
            ]) {
                mocks.executeIdempotentOperation.mockImplementationOnce(({ execute }) => execute({ $queryRaw: lock }));
                await expect(invoke()).rejects.toMatchObject({ statusCode: 503, code: "SERVICE_UNAVAILABLE" });
            }
            expect(lock).not.toHaveBeenCalled();
        } finally {
            env.DOCUMENT_EMAIL_READY = prior;
        }
    });

    it("blocks sequential advancement before reading or writing the next invitation", async () => {
        const prior = env.DOCUMENT_EMAIL_READY;
        const findRecipient = vi.fn();
        const createSession = vi.fn();
        const tx = {
            revisionRecipient: { findFirst: findRecipient },
            signingSession: { create: createSession },
        } as unknown as Parameters<typeof createInvitationSession>[0];
        const now = new Date();
        env.DOCUMENT_EMAIL_READY = false;
        try {
            await expect(createInvitationSession(
                tx, envelopeId, revisionId, revisionRecipientId, recipientId, now, now, "sequential",
            )).rejects.toMatchObject({ statusCode: 503, code: "SERVICE_UNAVAILABLE" });
            expect(findRecipient).not.toHaveBeenCalled();
            expect(createSession).not.toHaveBeenCalled();
        } finally {
            env.DOCUMENT_EMAIL_READY = prior;
        }
    });

    it("rejects sending an envelope already marked sent", async () => {
        mocks.executeIdempotentOperation.mockImplementationOnce(({ execute }) => execute({
            $queryRaw: vi.fn().mockResolvedValue([{ id: envelopeId }]),
            envelope: { findFirst: vi.fn().mockResolvedValue({
                id: envelopeId, status: "SENT", configurationVersion: 2, currentRevisionId: null,
            }) },
        }));

        await expect(revisionService.sendEnvelope(ownerId, input, "send-envelope-test"))
            .rejects.toMatchObject({ statusCode: 409, message: "Only draft envelopes can be sent" });
    });

    it("rejects reissuing a completed envelope even when its working configuration differs", async () => {
        mocks.executeIdempotentOperation.mockImplementationOnce(({ execute }) => execute({
            $queryRaw: vi.fn().mockResolvedValue([{ id: envelopeId }]),
            envelope: { findFirst: vi.fn().mockResolvedValue({
                id: envelopeId, status: "COMPLETED", configurationVersion: 2,
                issuedConfigurationVersion: 1, currentRevisionId: revisionId,
            }) },
        }));

        await expect(revisionService.reissueEnvelope(ownerId, {
            ...input, expectedCurrentRevisionId: revisionId, reason: "Change requested", confirmReissue: true,
        }, "reissue-envelope-test"))
            .rejects.toMatchObject({ statusCode: 409, message: "Only draft envelopes can be modified" });
    });
});

describe("creator signing preview", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.prisma.auditEvent.findMany.mockResolvedValue([]);
        mocks.prisma.envelopeRevision.findFirst.mockResolvedValue({
            id: revisionId,
            revisionNumber: 1,
            snapshot: {
                signingMode: "SEQUENTIAL",
                document: { assetId: issuedSourceId, storageKey: "private/path.pdf" },
                fields: [
                    {
                        id: "field-submitted",
                        recipientId,
                        type: "TEXT",
                        label: "Name",
                        pageNumber: 1,
                        x: 0.1,
                        y: 0.2,
                        width: 0.3,
                        height: 0.05,
                        required: true,
                        configuration: null,
                        radioGroupId: null,
                    },
                    {
                        id: "field-draft",
                        recipientId,
                        type: "TEXT",
                        label: "Address",
                        pageNumber: 1,
                        x: 0.1,
                        y: 0.3,
                        width: 0.3,
                        height: 0.05,
                        required: false,
                        configuration: null,
                        radioGroupId: null,
                    },
                ],
            },
            envelope: { status: "IN_PROGRESS", currentRevisionId: revisionId },
            recipients: [{
                id: revisionRecipientId,
                recipientId,
                name: "Recipient",
                role: "SIGNER",
                signingOrder: 2,
                status: "COMPLETED",
                completedAt: new Date("2026-12-07T08:00:00.000Z"),
            }],
        });
        mocks.prisma.fieldValue.findMany.mockResolvedValue([{
            fieldId: "field-submitted",
            recipientId,
            revisionRecipientId,
            value: "A. Recipient",
            status: "SUBMITTED",
            submittedAt: new Date("2026-12-07T08:00:00.000Z"),
            signatureArtifact: null,
        }]);
    });

    it("returns revision geometry and submitted values without exposing draft values", async () => {
        const preview = await revisionService.getCreatorSigningPreview(ownerId, envelopeId, revisionId);

        expect(preview.envelopeStatus).toBe("IN_PROGRESS");
        expect(preview.sourceAssetId).toBe(issuedSourceId);
        expect(preview.signingMode).toBe("SEQUENTIAL");
        expect(preview).not.toHaveProperty("storageKey");
        expect(preview.recipients[0]).toMatchObject({ signingOrder: 2, status: "COMPLETED" });
        expect(preview.fields.map((field) => field.fieldId)).toEqual(["field-submitted", "field-draft"]);
        expect(preview.fields[0]?.value).toBe("A. Recipient");
        expect(preview.fields[1]?.value).toBeNull();
        expect(mocks.prisma.fieldValue.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    envelopeRevisionId: revisionId,
                    OR: [{ status: "SUBMITTED", submittedAt: { not: null } }],
                }),
            }),
        );
        expect(mocks.getStorageProvider).not.toHaveBeenCalled();
    });

    it("returns opted-in drafts for the current revision, suppresses unchanged responses and removes withdrawn drafts", async () => {
        const initial = await mocks.prisma.envelopeRevision.findFirst();
        initial.recipients[0].status = "VIEWED";
        mocks.prisma.auditEvent.findMany.mockResolvedValue([{ actorRecipientId: recipientId, eventType: "SIGNING_DRAFT_SHARING_GRANTED" }]);
        mocks.prisma.fieldValue.findMany.mockResolvedValue([{
            fieldId: "field-draft", recipientId, revisionRecipientId, status: "DRAFT",
            value: "Shared draft", submittedAt: null, signatureArtifact: null,
        }]);
        const preview = await revisionService.getCreatorSigningPreview(ownerId, envelopeId, revisionId);
        expect(preview.fields[1]).toMatchObject({ value: "Shared draft", savedDraft: true, submittedAt: null });
        const unchanged = await revisionService.getCreatorSigningPreview(ownerId, envelopeId, revisionId, preview.previewVersion);
        expect(unchanged).toMatchObject({ unchanged: true, fields: [] });
        mocks.prisma.auditEvent.findMany.mockResolvedValue([
            { actorRecipientId: recipientId, eventType: "SIGNING_DRAFT_SHARING_WITHDRAWN" },
            { actorRecipientId: recipientId, eventType: "SIGNING_DRAFT_SHARING_GRANTED" },
        ]);
        const withdrawn = await revisionService.getCreatorSigningPreview(ownerId, envelopeId, revisionId, preview.previewVersion);
        expect(withdrawn.unchanged).toBe(false);
        expect(withdrawn.fields[1]).toMatchObject({ value: null, savedDraft: false });
    });

    it("does not read values if the revision is not owned by the creator", async () => {
        mocks.prisma.envelopeRevision.findFirst.mockResolvedValue(null);

        await expect(revisionService.getCreatorSigningPreview(ownerId, envelopeId, revisionId))
            .rejects.toMatchObject({ statusCode: 404 });

        expect(mocks.prisma.fieldValue.findMany).not.toHaveBeenCalled();
    });

    it("does not presign a signature asset outside the submitting recipient's scope", async () => {
        mocks.prisma.envelopeRevision.findFirst.mockResolvedValue({
            id: revisionId,
            revisionNumber: 1,
            snapshot: {
                fields: [{
                    id: "field-signature",
                    recipientId,
                    type: "SIGNATURE",
                    label: "Signature",
                    pageNumber: 1,
                    x: 0.1,
                    y: 0.4,
                    width: 0.3,
                    height: 0.1,
                    required: true,
                    configuration: null,
                    radioGroupId: null,
                }],
            },
            envelope: { status: "IN_PROGRESS" },
            recipients: [{ id: revisionRecipientId, recipientId, name: "Recipient", role: "SIGNER", status: "COMPLETED", completedAt: new Date() }],
        });
        mocks.prisma.fieldValue.findMany.mockResolvedValue([{
            fieldId: "field-signature",
            recipientId,
            revisionRecipientId,
            value: null,
            status: "SUBMITTED",
            submittedAt: new Date("2026-12-07T08:00:00.000Z"),
            signatureArtifact: {
                envelopeRevisionId: revisionId,
                revisionRecipientId,
                type: "UPLOADED",
                adoptedText: null,
                styleId: null,
                asset: {
                    id: "d4d39562-46dc-446a-8d66-a61797d9c256",
                    ownerId: null,
                    bucket: "private",
                    objectKey: "assets/signing-recipients/another-recipient/sessions/session/signature.png",
                    mimeType: "image/png",
                    purpose: "SIGNATURE",
                    status: "READY",
                    checksum: "abc",
                    verifiedAt: new Date("2026-12-07T08:00:00.000Z"),
                    deletedAt: null,
                },
            },
        }]);

        const preview = await revisionService.getCreatorSigningPreview(ownerId, envelopeId, revisionId);

        expect(preview.fields[0]?.signaturePreviewUrl).toBeNull();
        expect(mocks.getStorageProvider).not.toHaveBeenCalled();
    });
});
