import type { Prisma } from "../../generated/prisma/client.js";

export const lockOwnedEnvelope = async (
    tx: Prisma.TransactionClient,
    ownerId: string,
    envelopeId: string
): Promise<boolean> => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "envelopes"
        WHERE "id" = ${envelopeId}::UUID
          AND "creator_id" = ${ownerId}::UUID
          AND "deleted_at" IS NULL
        FOR UPDATE
    `;
    return rows.length === 1;
};

export const incrementEnvelopeStructuralVersion = (
    tx: Prisma.TransactionClient,
    envelopeId: string
) => tx.envelope.update({
    where: { id: envelopeId },
    data: { structuralVersion: { increment: 1 } },
    select: { structuralVersion: true },
});
