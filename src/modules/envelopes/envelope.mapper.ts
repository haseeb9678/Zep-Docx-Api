import { createHash } from "node:crypto";
import { z } from "zod";

import { AppError } from "../../common/errors/app.error.js";
import type { EnvelopeSummary, EnvelopeView } from "./envelope.types.js";
import type { EnvelopeCursor } from "./envelope.types.js";
import type { EnvelopeListFilters } from "./envelope.validation.js";

const cursorSchema = z.strictObject({
    version: z.literal(1),
    createdAt: z.iso.datetime(),
    id: z.uuid(),
    filterHash: z.string().length(64),
});

export const envelopeFilterHash = (
    filters: EnvelopeListFilters
): string => createHash("sha256")
    .update(JSON.stringify({
        status: filters.status ?? null,
        ...(filters.statuses && { statuses: Array.from(new Set(filters.statuses)).sort() }),
        search: filters.search?.toLocaleLowerCase("en-US") ?? null,
        sort: filters.sort === "OLDEST" ? "createdAt:asc,id:asc" : "createdAt:desc,id:desc",
        ...(filters.createdFrom && { createdFrom: filters.createdFrom }),
        ...(filters.createdBefore && { createdBefore: filters.createdBefore }),
    }))
    .digest("hex");

export const encodeEnvelopeCursor = (
    cursor: Omit<EnvelopeCursor, "filterHash"> & { filterHash: string }
): string => Buffer.from(JSON.stringify({
    version: 1,
    createdAt: cursor.createdAt.toISOString(),
    id: cursor.id,
    filterHash: cursor.filterHash,
})).toString("base64url");

export const decodeEnvelopeCursor = (
    value: string | undefined,
    filters: EnvelopeListFilters
): EnvelopeCursor | undefined => {
    if (value === undefined) return undefined;
    try {
        const decoded = Buffer.from(value, "base64url").toString("utf8");
        const parsed = cursorSchema.parse(JSON.parse(decoded));
        if (parsed.filterHash !== envelopeFilterHash(filters)) {
            throw new Error("Cursor filters do not match");
        }
        return {
            createdAt: new Date(parsed.createdAt),
            id: parsed.id,
            filterHash: parsed.filterHash,
        };
    } catch {
        throw new AppError("Invalid or incompatible pagination cursor", 400, "BAD_USER_INPUT");
    }
};

export const toEnvelopeView = (envelope: EnvelopeSummary): EnvelopeView => ({
    id: envelope.id,
    creatorId: envelope.creatorId,
    title: envelope.title,
    subject: envelope.subject,
    message: envelope.message,
    status: envelope.status,
    signingMode: envelope.signingMode,
    shareSubmittedFields: envelope.shareSubmittedFields,
    configurationVersion: envelope.configurationVersion,
    structuralVersion: envelope.structuralVersion,
    issuedConfigurationVersion: envelope.issuedConfigurationVersion,
    currentRevisionId: envelope.currentRevisionId,
    workingConfigurationDiffersFromIssuedRevision: Boolean(
        envelope.currentRevisionId &&
        (
            envelope.issuedConfigurationVersion === null ||
            envelope.configurationVersion !== envelope.issuedConfigurationVersion
        )
    ),
    expiresAt: envelope.expiresAt?.toISOString() ?? null,
    sentAt: envelope.sentAt?.toISOString() ?? null,
    completedAt: envelope.completedAt?.toISOString() ?? null,
    voidedAt: envelope.voidedAt?.toISOString() ?? null,
    createdAt: envelope.createdAt.toISOString(),
    updatedAt: envelope.updatedAt.toISOString(),
});
