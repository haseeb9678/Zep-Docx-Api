import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    lookup: vi.fn(),
    session: vi.fn(),
    existing: vi.fn(),
    own: vi.fn(),
    submitted: vi.fn(),
    consent: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    signatureUpsert: vi.fn(),
    findAsset: vi.fn(),
    audit: vi.fn(),
    sharing: vi.fn(),
    storage: vi.fn(),
    transaction: vi.fn(),
    invite: vi.fn(),
    recipients: vi.fn(),
}));
const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: "envelope" }]),
    fieldValue: { create: mocks.create, update: mocks.update, updateMany: vi.fn(), findFirst: vi.fn().mockResolvedValue(null) },
    signatureArtifact: { upsert: mocks.signatureUpsert },
    envelope: { findUnique: vi.fn(), update: vi.fn() },
    revisionRecipient: { update: vi.fn() },
    signingSession: { updateMany: vi.fn() },
    pdfGenerationJob: { upsert: vi.fn() },
    outboxEvent: { create: vi.fn() },
    auditEvent: { findMany: mocks.sharing },
};
vi.mock("../../infrastructure/database/prisma.js", () => ({
    prisma: {
        signingSession: { findFirst: mocks.lookup },
        $transaction: mocks.transaction,
    },
}));
vi.mock("../../common/idempotency/idempotency.service.js", () => ({
    executeIdempotentOperation: async ({ execute }: { execute: (client: typeof tx) => Promise<{ responseBody: unknown }> }) =>
        (await execute(tx)).responseBody,
}));
vi.mock("../../infrastructure/storage/storage.service.js", () => ({ getStorageProvider: mocks.storage }));
vi.mock("../revisions/revision.service.js", () => ({ createInvitationSession: mocks.invite, invitationExpiration: vi.fn() }));
vi.mock("../finalization/completion-link.js", () => ({ createCompletionAccessToken: () => ({ token: "fixture" }) }));
vi.mock("./signing.repository.js", () => ({
    signingRepository: {
        findSessionByCredential: mocks.session,
        findConsent: mocks.consent,
        findAsset: mocks.findAsset,
        findFieldValueIdentities: mocks.existing,
        findFieldValues: mocks.own,
        findSharedSubmittedValues: mocks.submitted,
        findRevisionRecipients: mocks.recipients,
        createAudit: mocks.audit,
    },
}));

import { signingService } from "./signing.service.js";

const ownField = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const otherField = "971c6cc3-e9d0-4308-9838-dd54ce1d7a45";
const otherSignature = "ebdbcbe2-2559-4736-972b-45389eb09b95";
const credential = "S".repeat(43);
const revision = "4716418c-cdd1-4f6f-adf5-372d6d41c091";
const revisionRecipient = { id: "rr", recipientId: "mine", role: "SIGNER", status: "VIEWED" };
const session = {
    id: "session", envelopeId: "envelope", envelopeRevisionId: revision,
    revisionRecipientId: "rr", recipientId: "mine", revisionRecipient,
    revision: {
        envelope: { currentRevisionId: revision, status: "SENT", expiresAt: null, signingMode: "SEQUENTIAL", shareSubmittedFields: false },
        snapshot: { fields: [
            { id: ownField, recipientId: "mine", type: "EMAIL", required: true, valueSource: "MANUAL" },
            { id: otherField, recipientId: "theirs", type: "TEXT", configuration: { prefilledValue: "private-config" } },
            { id: otherSignature, recipientId: "theirs", type: "SIGNATURE" },
        ] },
    },
};

describe("recipient field authorization", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.lookup.mockResolvedValue(session);
        mocks.session.mockResolvedValue(session);
        mocks.existing.mockResolvedValue([]);
        mocks.own.mockResolvedValue([]);
        mocks.submitted.mockResolvedValue([]);
        mocks.consent.mockResolvedValue({ id: "consent" });
        mocks.sharing.mockResolvedValue([]);
        mocks.transaction.mockImplementation((execute: (client: typeof tx) => unknown) => execute(tx));
    });

    it("records only this recipient's draft sharing choice for the current revision", async () => {
        await expect(signingService.setDraftSharing(credential, true)).resolves.toEqual({ shareSavedDrafts: true });
        expect(mocks.audit).toHaveBeenCalledWith(tx, expect.objectContaining({
            envelopeRevisionId: revision, actorRecipientId: "mine", entityId: "rr",
            eventType: "SIGNING_DRAFT_SHARING_GRANTED",
        }));
        mocks.sharing.mockResolvedValue([{ actorRecipientId: "mine", eventType: "SIGNING_DRAFT_SHARING_GRANTED", createdAt: new Date() }]);
        await expect(signingService.setDraftSharing(credential, false)).resolves.toEqual({ shareSavedDrafts: false });
        expect(mocks.audit).toHaveBeenLastCalledWith(tx, expect.objectContaining({
            eventType: "SIGNING_DRAFT_SHARING_WITHDRAWN",
        }));
    });

    describe("signature artifact adoption", () => {
        beforeEach(() => {
            vi.clearAllMocks();
            mocks.lookup.mockResolvedValue(session);
            mocks.session.mockResolvedValue(session);
            mocks.transaction.mockImplementation((execute: (client: typeof tx) => unknown) => execute(tx));
        });

        it("reuses the existing same-method artifact for the same typed signature", async () => {
            mocks.signatureUpsert.mockResolvedValue({
                id: "existing-artifact",
                type: "TYPED",
                checksum: "existing-checksum",
            });

            const result = await signingService.createSignature({
                signingCredential: credential,
                method: "TYPED",
                adoptedText: "Alex Doe",
                styleId: "SCRIPT_1",
            }, "typed-signature-key");

            expect(result).toEqual({
                artifactId: "existing-artifact",
                checksum: "existing-checksum",
                method: "TYPED",
            });
            expect(mocks.signatureUpsert).toHaveBeenCalledWith(expect.objectContaining({
                where: {
                    revisionRecipientId_envelopeRevisionId_checksum: {
                        revisionRecipientId: "rr",
                        envelopeRevisionId: revision,
                        checksum: expect.any(String),
                    },
                },
                create: expect.objectContaining({ type: "TYPED", adoptedText: "Alex Doe", assetId: null }),
                update: {},
            }));
            expect(mocks.audit).not.toHaveBeenCalled();
        });

        it("records an audit event only when it creates a signature artifact", async () => {
            mocks.signatureUpsert.mockImplementation(async ({ create }: { create: { id: string; type: string; checksum: string } }) => create);

            const result = await signingService.createSignature({
                signingCredential: credential,
                method: "TYPED",
                adoptedText: "Alex Doe",
                styleId: "SCRIPT_1",
            }, "typed-signature-key");

            expect(result.artifactId).toBeDefined();
            expect(mocks.audit).toHaveBeenCalledOnce();
        });

        it("stores typed appearance images separately for signatures and initials with the same PNG", async () => {
            const ownSignature = "b4b17ad0-f230-4936-a5f3-fa708f0e2ad9";
            const ownInitials = "d27f61a5-9091-4596-9d02-f7dd7728a9e3";
            const sessionWithMarks = { ...session, revision: { ...session.revision, snapshot: { fields: [
                { id: ownSignature, recipientId: "mine", type: "SIGNATURE", valueSource: "MANUAL" },
                { id: ownInitials, recipientId: "mine", type: "INITIALS", valueSource: "MANUAL" },
            ] } } };
            mocks.lookup.mockResolvedValue(sessionWithMarks);
            mocks.session.mockResolvedValue(sessionWithMarks);
            mocks.signatureUpsert.mockImplementation(async ({ create }) => create);
            const adopt = (fieldId: string, assetId: string, key: string) => signingService.createSignature({
                signingCredential: credential, fieldId, assetId, method: "TYPED", adoptedText: "AD", styleId: "SCRIPT_2",
            }, key);
            const asset = {
                id: "2392db19-8e76-4257-8dbe-f4c4aecfac78", status: "READY", ownerId: null, deletedAt: null,
                checksum: "a".repeat(64), verifiedAt: new Date(), mimeType: "image/png",
                objectKey: "assets/signing-recipients/rr/sessions/session/verified.png",
            };
            mocks.findAsset.mockResolvedValue({ ...asset, purpose: "SIGNATURE" });
            const signature = await adopt(ownSignature, asset.id, "signature-image-key");
            await expect(adopt(ownInitials, asset.id, "invalid-initials-key")).rejects.toThrow("invalid or unverified");

            const initialsAssetId = "62b06638-5825-4678-8537-2ff7be41d12b";
            mocks.findAsset.mockResolvedValue({ ...asset, id: initialsAssetId, purpose: "INITIALS" });
            const initials = await adopt(ownInitials, initialsAssetId, "initials-image-key");

            expect(initials.checksum).not.toBe(signature.checksum);
            expect(mocks.signatureUpsert.mock.calls.map(([{ create }]) => create)).toMatchObject([
                { assetId: asset.id, type: "TYPED", styleId: "SCRIPT_2", renderingVersion: 2 },
                { assetId: initialsAssetId, type: "TYPED", styleId: "SCRIPT_2", renderingVersion: 2 },
            ]);
        });
    });

    it("keeps other fields private until sharing is enabled and the viewer consents", async () => {
        const allowed = { ...session, revision: { ...session.revision, envelope: { ...session.revision.envelope, shareSubmittedFields: true } } };
        expect(await signingService.getFields(credential)).toHaveLength(1);
        mocks.session.mockResolvedValue(allowed);
        mocks.consent.mockResolvedValueOnce(null);
        expect(await signingService.getFields(credential)).toHaveLength(1);
        expect(mocks.submitted).not.toHaveBeenCalled();
    });

    it("shares submitted ordinary values and verified signature appearances without exposing artifact IDs", async () => {
        mocks.session.mockResolvedValue({ ...session, revision: { ...session.revision, envelope: { ...session.revision.envelope, shareSubmittedFields: true } } });
        const owner = { recipientId: "theirs", revisionRecipientId: "other-rr", revisionRecipient: { recipientId: "theirs" } };
        const artifact = {
            id: "other-artifact", type: "DRAWN", envelopeRevisionId: revision, revisionRecipientId: "other-rr",
            asset: { id: "asset", ownerId: null, status: "READY", deletedAt: null, verifiedAt: new Date(),
                checksum: "verified", mimeType: "image/png", purpose: "SIGNATURE", bucket: "private",
                objectKey: "assets/signing-recipients/other-rr/sessions/session/verified.png" },
        };
        const grant = vi.fn().mockResolvedValue("https://example.com/preview");
        mocks.storage.mockReturnValue({ createPresignedDownloadUrl: grant });
        mocks.submitted.mockResolvedValue([
            { ...owner, fieldId: otherField, value: "Released value" },
            { ...owner, fieldId: otherSignature, signatureArtifact: artifact },
        ]);
        const result = await signingService.getFields(credential);
        expect(result[1]).toMatchObject({ readOnly: true, assignedToViewer: false, value: "Released value", configuration: null });
        expect(result[2]).toMatchObject({ readOnly: true, assignedToViewer: false, signatureArtifactId: null, signaturePreviewUrl: "https://example.com/preview" });
        expect(grant).toHaveBeenCalledOnce();
        mocks.submitted.mockResolvedValue([{ ...owner, fieldId: otherSignature, signatureArtifact: { ...artifact, revisionRecipientId: "wrong-actor" } }]);
        expect(await signingService.getFields(credential)).toHaveLength(1);
        expect(grant).toHaveBeenCalledOnce();
    });

    it("offers an approver approval and decline without signer permissions", async () => {
        mocks.session.mockResolvedValue({
            ...session, revisionRecipient: { ...revisionRecipient, role: "APPROVER" },
            revision: { ...session.revision, snapshot: { title: "Agreement", document: { name: "agreement.pdf", pageCount: 1 }, fields: [] } },
        });
        expect((await signingService.getContext(credential)).permissions).toMatchObject({
            canView: true, canApprove: true, canDecline: true, canSubmit: false, canEditDraftFields: false,
        });
    });

    it("blocks writing another recipient's field and submitted fields", async () => {
        const save = (fieldId: string) => signingService.saveFields({
            signingCredential: credential, updates: [{ fieldId, value: null }],
        }, "save-fixture");
        await expect(save(otherField)).rejects.toMatchObject({ statusCode: 403 });
        mocks.existing.mockResolvedValue([{ id: "saved", fieldId: ownField, status: "SUBMITTED" }]);
        await expect(save(ownField)).rejects.toMatchObject({ statusCode: 409 });
        expect(mocks.create).not.toHaveBeenCalled();
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it("rejects expired or revoked credentials, stale revisions and waiting recipients before serving the PDF", async () => {
        mocks.lookup.mockResolvedValueOnce(null);
        await expect(signingService.getDocumentDownloadUrl(credential)).rejects.toMatchObject({ statusCode: 401 });
        mocks.session.mockResolvedValueOnce({ ...session, revision: { ...session.revision, envelope: { ...session.revision.envelope, currentRevisionId: "new" } } });
        await expect(signingService.getDocumentDownloadUrl(credential)).rejects.toThrow("superseded");
        mocks.session.mockResolvedValueOnce({ ...session, revisionRecipient: { ...revisionRecipient, status: "WAITING" } });
        await expect(signingService.getDocumentDownloadUrl(credential)).rejects.toThrow("Waiting for signing order");
        expect(mocks.storage).not.toHaveBeenCalled();
    });

    it("advances a sequential signer and leaves the agreement in progress while another action is required", async () => {
        tx.envelope.findUnique.mockResolvedValue(session.revision.envelope);
        mocks.own.mockResolvedValue([{ fieldId: ownField, value: "alex@example.test", signatureArtifactId: null }]);
        mocks.recipients.mockResolvedValue([
            { ...revisionRecipient, status: "COMPLETED" },
            { id: "next", recipientId: "other", role: "SIGNER", status: "WAITING", signingOrder: 2 },
        ]);
        const result = await signingService.submitSignature({ signingCredential: credential, revisionId: revision, confirmSigningIntent: true }, "submit-fixture");
        expect(result.status).toBe("AWAITING_OTHER_RECIPIENTS");
        expect(tx.fieldValue.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "SUBMITTED" }) }));
        expect(mocks.invite).toHaveBeenCalledTimes(1);
        expect(mocks.invite.mock.lastCall?.at(-1)).toBe("sequential");
        expect(tx.envelope.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "IN_PROGRESS" } }));
        expect(tx.pdfGenerationJob.upsert).not.toHaveBeenCalled();
        expect(tx.outboxEvent.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            data: expect.objectContaining({ eventType: "RECIPIENT_ACTION_COMPLETED", payload: { revisionRecipientId: "rr" } }),
        }));
    });

    it("queues finalization after the last required action in a parallel revision", async () => {
        tx.envelope.findUnique.mockResolvedValue(session.revision.envelope);
        mocks.session.mockResolvedValue({ ...session, revision: { ...session.revision, envelope: { ...session.revision.envelope, signingMode: "PARALLEL" } } });
        mocks.own.mockResolvedValue([{ fieldId: ownField, value: "alex@example.test", signatureArtifactId: null }]);
        mocks.recipients.mockResolvedValue([{ ...revisionRecipient, status: "COMPLETED" }]);
        const result = await signingService.submitSignature({ signingCredential: credential, revisionId: revision, confirmSigningIntent: true }, "submit-fixture");
        expect(result.status).toBe("FINALIZATION_READY");
        expect(tx.envelope.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "FINALIZING" } }));
        expect(tx.pdfGenerationJob.upsert).toHaveBeenCalledTimes(1);
        expect(tx.outboxEvent.create).toHaveBeenCalledTimes(1);
        expect(mocks.invite).not.toHaveBeenCalled();
    });
});
