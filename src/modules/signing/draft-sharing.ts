import type { Prisma } from "../../generated/prisma/client.js";

export const draftSharingGranted = "SIGNING_DRAFT_SHARING_GRANTED";
export const draftSharingWithdrawn = "SIGNING_DRAFT_SHARING_WITHDRAWN";

export async function draftSharingByRecipient(
    db: Pick<Prisma.TransactionClient, "auditEvent">,
    envelopeId: string,
    revisionId: string,
    recipientId?: string,
) {
    const events = await db.auditEvent.findMany({
        where: {
            envelopeId, envelopeRevisionId: revisionId, actorType: "RECIPIENT",
            ...(recipientId && { actorRecipientId: recipientId }),
            eventType: { in: [draftSharingGranted, draftSharingWithdrawn] },
        },
        select: { actorRecipientId: true, eventType: true, createdAt: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        ...(recipientId && { take: 1 }),
    });
    const sharing = new Map<string, { enabled: boolean; recordedAt: Date }>();
    for (const event of events) {
        if (event.actorRecipientId && !sharing.has(event.actorRecipientId)) {
            sharing.set(event.actorRecipientId, {
                enabled: event.eventType === draftSharingGranted,
                recordedAt: event.createdAt,
            });
        }
    }
    return sharing;
}
