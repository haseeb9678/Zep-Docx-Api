import type { RecipientRecord, RecipientView } from "./recipient.types.js";

export const toRecipientView = (recipient: RecipientRecord): RecipientView => ({
    id: recipient.id,
    envelopeId: recipient.envelopeId,
    name: recipient.name,
    email: recipient.email,
    phone: recipient.phone,
    company: recipient.company,
    jobTitle: recipient.jobTitle,
    role: recipient.role,
    signingOrder: recipient.signingOrder,
    colorIndex: recipient.colorIndex,
    status: recipient.status,
    viewedAt: recipient.viewedAt?.toISOString() ?? null,
    signedAt: recipient.signedAt?.toISOString() ?? null,
    declinedAt: recipient.declinedAt?.toISOString() ?? null,
    createdAt: recipient.createdAt.toISOString(),
    updatedAt: recipient.updatedAt.toISOString(),
});
