import type { Prisma } from "../../generated/prisma/client.js";

export interface FieldAuditContext {
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

export interface FieldView {
    id: string;
    envelopeId: string;
    documentId: string;
    recipientId: string;
    type: string;
    label: string | null;
    placeholder: string | null;
    pageNumber: number;
    x: number;
    y: number;
    width: number;
    height: number;
    required: boolean;
    readOnly: boolean;
    valueSource: string;
    configuration: Prisma.JsonValue | null;
    radioGroupId: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface FieldMutationResult {
    fields: FieldView[];
    structuralVersion: number;
}

export type FieldRecord = Prisma.DocumentFieldGetPayload<{
    select: typeof fieldSelect;
}>;

export const fieldSelect = {
    id: true,
    envelopeId: true,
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
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.DocumentFieldSelect;
