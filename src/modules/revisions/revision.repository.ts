import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { developmentEmailAggregate, productionEmailAggregate } from "./local-document-email.js";

export const revisionRepository = {
    findOwnedEnvelope(tx: Prisma.TransactionClient, ownerId: string, envelopeId: string) {
        return tx.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: {
                id: true,
                creatorId: true,
                creator: { select: { firstName: true, lastName: true } },
                title: true,
                subject: true,
                message: true,
                status: true,
                signingMode: true,
                currentRevisionId: true,
                configurationVersion: true,
                structuralVersion: true,
                issuedConfigurationVersion: true,
                expiresAt: true,
                sentAt: true,
                completedAt: true,
                voidedAt: true,
                document: {
                    select: {
                        id: true,
                        envelopeId: true,
                        sourceAssetId: true,
                        name: true,
                        pageCount: true,
                        deletedAt: true,
                        sourceAsset: {
                            select: {
                                id: true,
                                ownerId: true,
                                objectKey: true,
                                originalFilename: true,
                                mimeType: true,
                                sizeBytes: true,
                                checksum: true,
                                purpose: true,
                                status: true,
                                verifiedAt: true,
                                pdfPageCount: true,
                            },
                        },
                    },
                },
            },
        });
    },

    findOwnedEnvelopeOutsideTransaction(ownerId: string, envelopeId: string) {
        return prisma.envelope.findFirst({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            select: { id: true, currentRevisionId: true, configurationVersion: true, status: true },
        });
    },

    findRecipients(tx: Prisma.TransactionClient, envelopeId: string) {
        return tx.recipient.findMany({
            where: { envelopeId, deletedAt: null },
            select: {
                id: true,
                envelopeId: true,
                name: true,
                email: true,
                role: true,
                signingOrder: true,
                status: true,
            },
            orderBy: [{ signingOrder: "asc" }, { id: "asc" }],
        });
    },

    findFields(tx: Prisma.TransactionClient, envelopeId: string, documentId: string) {
        return tx.documentField.findMany({
            where: { envelopeId, documentId, deletedAt: null },
            select: {
                id: true,
                documentId: true,
                recipientId: true,
                type: true,
                label: true,
                placeholder: true,
                pageNumber: true,
                x: true,
                y: true,
                width: true,
                height: true,
                required: true,
                readOnly: true,
                valueSource: true,
                configuration: true,
                radioGroupId: true,
            },
            orderBy: [{ pageNumber: "asc" }, { id: "asc" }],
        });
    },

    getMaxRevisionNumber(tx: Prisma.TransactionClient, envelopeId: string) {
        return tx.envelopeRevision.aggregate({
            where: { envelopeId },
            _max: { revisionNumber: true },
        });
    },

    createRevision(
        tx: Prisma.TransactionClient,
        data: Prisma.EnvelopeRevisionUncheckedCreateInput
    ) {
        return tx.envelopeRevision.create({ data });
    },

    createRevisionRecipients(
        tx: Prisma.TransactionClient,
        data: Prisma.RevisionRecipientUncheckedCreateInput[]
    ) {
        return tx.revisionRecipient.createMany({ data });
    },

    createSigningSessions(
        tx: Prisma.TransactionClient,
        data: Prisma.SigningSessionUncheckedCreateInput[]
    ) {
        return tx.signingSession.createMany({ data });
    },

    updateRevisionRecipient(
        tx: Prisma.TransactionClient,
        where: Prisma.RevisionRecipientWhereUniqueInput,
        data: Prisma.RevisionRecipientUncheckedUpdateInput
    ) {
        return tx.revisionRecipient.update({ where, data });
    },

    findRevisionRecipient(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        envelopeRevisionId: string,
        recipientId: string
    ) {
        return tx.revisionRecipient.findUnique({
            where: {
                envelopeRevisionId_recipientId: {
                    envelopeRevisionId,
                    recipientId,
                },
            },
        });
    },

    findRevisionRecipients(
        tx: Prisma.TransactionClient,
        envelopeRevisionId: string
    ) {
        return tx.revisionRecipient.findMany({
            where: { envelopeRevisionId },
            orderBy: [{ signingOrder: "asc" }, { id: "asc" }],
        });
    },

    updateEnvelopeCurrentRevision(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        ownerId: string,
        revisionId: string,
        data: Prisma.EnvelopeUpdateManyMutationInput
    ) {
        return tx.envelope.updateMany({
            where: { id: envelopeId, creatorId: ownerId, deletedAt: null },
            data: { ...data, currentRevisionId: revisionId },
        });
    },

    revokeActiveSessions(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        envelopeRevisionId: string,
        revokedAt: Date
    ) {
        return tx.signingSession.updateMany({
            where: {
                envelopeId,
                envelopeRevisionId,
                revokedAt: null,
                completedAt: null,
            },
            data: { revokedAt },
        });
    },

    createOutboxEvents(
        tx: Prisma.TransactionClient,
        data: Prisma.OutboxEventUncheckedCreateInput[]
    ) {
        return tx.outboxEvent.createMany({ data });
    },

    cancelPendingInvitationEvents(
        tx: Prisma.TransactionClient,
        envelopeId: string,
        revisionId: string,
        cancelledAt: Date
    ) {
        return tx.outboxEvent.updateMany({
            where: {
                envelopeId,
                status: "PENDING",
                aggregateType: { in: [productionEmailAggregate, developmentEmailAggregate] },
                aggregateId: revisionId,
            },
            data: {
                status: "FAILED",
                processedAt: cancelledAt,
                lastError: "CANCELLED",
            },
        });
    },

    createAuditEvent(
        tx: Prisma.TransactionClient,
        data: Prisma.AuditEventUncheckedCreateInput
    ) {
        return tx.auditEvent.create({ data, select: { id: true } });
    },

    findRevision(tx: Prisma.TransactionClient, envelopeId: string, revisionId: string) {
        return tx.envelopeRevision.findFirst({
            where: { id: revisionId, envelopeId },
        });
    },

    listRevisions(ownerId: string, envelopeId: string, first: number, cursor?: { createdAt: Date; id: string }) {
        return prisma.envelopeRevision.findMany({
            where: {
                envelopeId,
                envelope: { is: { creatorId: ownerId, deletedAt: null } },
                ...(cursor && {
                    OR: [
                        { createdAt: { lt: cursor.createdAt } },
                        { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                    ],
                }),
            },
            select: {
                id: true,
                envelopeId: true,
                revisionNumber: true,
                configurationVersion: true,
                contentHash: true,
                issuedAt: true,
                reason: true,
                snapshotChecksum: true,
                createdById: true,
                createdAt: true,
                envelope: { select: { currentRevisionId: true } },
                recipients: {
                    select: { status: true },
                },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: first + 1,
        });
    },

    findOwnedRevision(ownerId: string, envelopeId: string, revisionId: string) {
        return prisma.envelopeRevision.findFirst({
            where: {
                id: revisionId,
                envelopeId,
                envelope: { is: { creatorId: ownerId, deletedAt: null } },
            },
            include: {
                recipients: true,
            },
        });
    },

    listLatestInvitationEvents(revisionId: string) {
        return prisma.$queryRaw<Array<{
            revisionRecipientId: string | null;
            status: "PENDING" | "PROCESSING" | "FAILED" | "PROCESSED";
            processedAt: Date | null;
            availableAt: Date;
            retrying: boolean;
            providerAccepted: boolean;
            suppressionReason: string | null;
            revoked: boolean;
        }>>`
            SELECT DISTINCT ON (recipient.id)
                recipient.id::text AS "revisionRecipientId",
                event.status::text AS status,
                event.processed_at AS "processedAt",
                event.available_at AS "availableAt",
                (event.attempts > 0 AND event.last_error IS NOT NULL) AS retrying,
                COALESCE(event.payload->'providerAccepted' = 'true'::jsonb, false) AS "providerAccepted",
                CASE event.last_error
                    WHEN 'FRONTEND_UNAVAILABLE' THEN 'A public HTTPS signing URL is not configured.'
                    WHEN 'LOCAL_RECIPIENT_NOT_AUTHORIZED' THEN 'This local test recipient is not authorized.'
                    WHEN 'SUPPRESSED' THEN 'The invitation is no longer eligible.'
                    ELSE NULL
                END AS "suppressionReason",
                COALESCE(event.last_error = 'CANCELLED', false) OR
                    (session.revoked_at IS NOT NULL AND session.completed_at IS NULL) AS revoked
            FROM "outbox_events" event
            JOIN "revision_recipients" recipient
              ON recipient.envelope_revision_id = event.aggregate_id
             AND recipient.envelope_id = event.envelope_id
             AND CASE WHEN event.payload->>'revisionRecipientId' IS NOT NULL
                      THEN event.payload->>'revisionRecipientId' = recipient.id::text
                      ELSE event.payload->>'recipientId' = recipient.recipient_id::text END
            LEFT JOIN "signing_sessions" session
              ON session.id::text = event.payload->>'sessionId'
             AND session.envelope_revision_id = recipient.envelope_revision_id
             AND session.envelope_id = recipient.envelope_id
             AND session.recipient_id = recipient.recipient_id
             AND (session.revision_recipient_id = recipient.id OR session.revision_recipient_id IS NULL)
            WHERE event.aggregate_type IN (${productionEmailAggregate}, ${developmentEmailAggregate})
              AND event.aggregate_id = ${revisionId}::uuid
              AND event.event_type = 'SIGNING_INVITATION_REQUESTED'
              AND (event.payload->>'sessionId' IS NULL OR session.id IS NOT NULL)
            ORDER BY recipient.id, event.created_at DESC, event.id DESC
        `;
    },

    expireDueEnvelopes(tx: Prisma.TransactionClient, limit: number, now: Date) {
        return tx.envelope.findMany({
            where: {
                expiresAt: { not: null, lte: now },
                deletedAt: null,
                status: { in: ["SENT", "IN_PROGRESS"] },
            },
            select: { id: true, creatorId: true, currentRevisionId: true },
            take: limit,
        });
    },

    createRevisionRecipientUpdate(
        tx: Prisma.TransactionClient,
        revisionId: string,
        recipientId: string,
        data: Prisma.RevisionRecipientUncheckedUpdateInput
    ) {
        return tx.revisionRecipient.update({
            where: {
                envelopeRevisionId_recipientId: {
                    envelopeRevisionId: revisionId,
                    recipientId,
                },
            },
            data,
        });
    },
};
