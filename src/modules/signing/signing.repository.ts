import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import type { SigningPrincipal } from "./signing.types.js";

export const signingRepository = {
    findInvitationByHash(tokenHash: string) {
        return prisma.signingSession.findUnique({
            where: { tokenHash },
            include: {
                revisionRecipient: true,
                revision: {
                    include: {
                        envelope: {
                            select: {
                                id: true,
                                creatorId: true,
                                title: true,
                                status: true,
                                signingMode: true,
                                expiresAt: true,
                                currentRevisionId: true,
                            },
                        },
                    },
                },
                recipient: true,
            },
        });
    },
    findSessionByCredential(tx: Prisma.TransactionClient, credentialHash: string) {
        return tx.signingSession.findFirst({
            where: {
                credentialHash,
                revokedAt: null,
                completedAt: null,
                credentialExpiresAt: { gt: new Date() },
            },
            include: {
                revisionRecipient: true,
                revision: {
                    include: {
                        envelope: {
                            select: {
                                id: true,
                                title: true,
                                creator: { select: { firstName: true, lastName: true } },
                                status: true,
                                signingMode: true,
                                expiresAt: true,
                                currentRevisionId: true,
                            },
                        },
                    },
                },
                recipient: true,
            },
        });
    },
    findConsent(tx: Prisma.TransactionClient, revisionRecipientId: string, revisionId: string, policyVersion: string) {
        return tx.electronicConsent.findFirst({
            where: {
                revisionRecipientId,
                envelopeRevisionId: revisionId,
                policyVersion,
            },
        });
    },
    findFieldValues(tx: Prisma.TransactionClient, revisionId: string, recipientId: string, revisionRecipientId: string) {
        return tx.fieldValue.findMany({
            where: {
                envelopeRevisionId: revisionId,
                recipientId,
                revisionRecipientId,
            },
            select: {
                id: true,
                fieldId: true,
                value: true,
                assetId: true,
                signatureArtifactId: true,
                status: true,
                submittedAt: true,
                signatureArtifact: {
                    select: {
                        id: true,
                        type: true,
                        envelopeRevisionId: true,
                        revisionRecipientId: true,
                        adoptedText: true,
                        styleId: true,
                        asset: {
                            select: {
                                id: true,
                                ownerId: true,
                                bucket: true,
                                objectKey: true,
                                mimeType: true,
                                purpose: true,
                                status: true,
                                checksum: true,
                                verifiedAt: true,
                                deletedAt: true,
                            },
                        },
                    },
                },
            },
        });
    },
    findFieldValueIdentities(tx: Prisma.TransactionClient, principal: SigningPrincipal, fieldIds: string[]) {
        return tx.fieldValue.findMany({
            where: {
                envelopeRevisionId: principal.revisionId,
                recipientId: principal.recipientId,
                fieldId: { in: fieldIds },
            },
            select: { id: true, fieldId: true, status: true },
        });
    },
    findArtifacts(tx: Prisma.TransactionClient, artifactIds: string[], revisionId: string, revisionRecipientId: string) {
        return tx.signatureArtifact.findMany({
            where: {
                id: { in: artifactIds },
                envelopeRevisionId: revisionId,
                revisionRecipientId,
            },
            include: {
                asset: {
                    select: {
                        id: true,
                        ownerId: true,
                        objectKey: true,
                        purpose: true,
                        status: true,
                        checksum: true,
                        verifiedAt: true,
                        deletedAt: true,
                    },
                },
            },
        });
    },
    findSubmittedOrdinaryValues(tx: Prisma.TransactionClient, revisionId: string, recipientId: string) {
        return tx.fieldValue.findMany({
            where: {
                envelopeRevisionId: revisionId,
                recipientId: { not: recipientId },
                status: "SUBMITTED",
                submittedAt: { not: null },
                signatureArtifactId: null,
                assetId: null,
                revisionRecipient: { status: "COMPLETED" },
            },
            select: { fieldId: true, recipientId: true, value: true, revisionRecipient: { select: { recipientId: true } } },
        });
    },
    findAsset(tx: Prisma.TransactionClient, assetId: string) {
        return tx.fileAsset.findFirst({
            where: { id: assetId, deletedAt: null },
        });
    },
    findRevisionSourceAsset(assetId: string) {
        return prisma.fileAsset.findFirst({
            where: {
                id: assetId,
                purpose: "SOURCE_PDF",
                status: "READY",
                deletedAt: null,
            },
            select: {
                id: true,
                bucket: true,
                objectKey: true,
                mimeType: true,
                checksum: true,
                verifiedAt: true,
                sizeBytes: true,
            },
        });
    },
    createAudit(tx: Prisma.TransactionClient, data: Prisma.AuditEventUncheckedCreateInput) {
        return tx.auditEvent.create({ data });
    },
    findRevisionRecipients(tx: Prisma.TransactionClient, revisionId: string) {
        return tx.revisionRecipient.findMany({
            where: { envelopeRevisionId: revisionId },
            orderBy: [{ signingOrder: "asc" }, { id: "asc" }],
        });
    },
};
