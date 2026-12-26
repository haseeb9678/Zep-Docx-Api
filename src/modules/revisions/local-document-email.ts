import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app.error.js";
import { isLoopbackFrontend } from "../../config/frontend-url.js";
import type { Prisma } from "../../generated/prisma/client.js";

export const localDocumentEmailEvent = "LOCAL_DOCUMENT_EMAIL_AUTHORIZED";

export const signingFrontendUrl = () => new URL(env.SIGNING_FRONTEND_URL ?? env.CLIENT_URL);

export const isLocalSigningServer = () => env.NODE_ENV === "development" &&
    isLoopbackFrontend(signingFrontendUrl().hostname);

export function requireDocumentEmailReady() {
    if (env.DOCUMENT_EMAIL_READY === false) {
        throw new AppError("Document email is temporarily unavailable.", 503, "SERVICE_UNAVAILABLE");
    }
}

export async function hasLocalDocumentEmailAuthorization(
    db: Pick<Prisma.TransactionClient, "auditEvent">, envelopeId: string, revisionId: string,
) {
    return Boolean(await db.auditEvent.findFirst({
        where: { envelopeId, envelopeRevisionId: revisionId, actorType: "USER", eventType: localDocumentEmailEvent },
        select: { id: true },
    }));
}
