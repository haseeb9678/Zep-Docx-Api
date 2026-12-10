import type { Prisma, Recipient } from "../../generated/prisma/client.js";

export interface RecipientAuditContext {
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

export interface RecipientView {
    id: string;
    envelopeId: string;
    name: string;
    email: string;
    phone: string | null;
    company: string | null;
    jobTitle: string | null;
    role: "SIGNER" | "APPROVER" | "CC";
    colorIndex?: number | null;
    signingOrder: number;
    status: Recipient["status"];
    viewedAt: string | null;
    signedAt: string | null;
    declinedAt: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface RecipientMutationResult {
    recipient: RecipientView | null;
    configurationVersion: number;
}

export interface SigningOrderResult {
    signingMode: "SEQUENTIAL" | "PARALLEL";
    configurationVersion: number;
    recipients: RecipientView[];
}

export const recipientSelect = {
    id: true,
    envelopeId: true,
    name: true,
    email: true,
    phone: true,
    company: true,
    jobTitle: true,
    role: true,
    signingOrder: true,
    colorIndex: true,
    status: true,
    viewedAt: true,
    signedAt: true,
    declinedAt: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.RecipientSelect;

export type RecipientRecord = Prisma.RecipientGetPayload<{
    select: typeof recipientSelect;
}>;
