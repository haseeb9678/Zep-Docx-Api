import type { Prisma } from "../../generated/prisma/client.js";
import { envelopeSummarySelect } from "./envelope.repository.js";

export type EnvelopeSummary = Prisma.EnvelopeGetPayload<{
    select: typeof envelopeSummarySelect;
}>;

export interface EnvelopeAuditContext {
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

export interface EnvelopePage {
    items: EnvelopeView[];
    totalCount: number | null;
    pageInfo: {
        hasNextPage: boolean;
        endCursor: string | null;
        page?: number;
    };
}

export interface EnvelopeView {
    id: string;
    creatorId: string;
    title: string;
    subject: string;
    message: string | null;
    status: EnvelopeSummary["status"];
    signingMode: EnvelopeSummary["signingMode"];
    shareSubmittedFields: boolean;
    configurationVersion: number;
    structuralVersion: number;
    issuedConfigurationVersion: number | null;
    currentRevisionId: string | null;
    workingConfigurationDiffersFromIssuedRevision: boolean;
    expiresAt: string | null;
    sentAt: string | null;
    completedAt: string | null;
    voidedAt: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface EnvelopeCursor {
    createdAt: Date;
    id: string;
    filterHash: string;
}
