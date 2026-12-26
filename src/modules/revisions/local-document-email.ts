import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app.error.js";
import type { Prisma } from "../../generated/prisma/client.js";

export const localSigningOrigin = "http://localhost:4200";
export const localDocumentEmailEvent = "LOCAL_DOCUMENT_EMAIL_AUTHORIZED";

export const isLocalSigningServer = () => env.NODE_ENV === "development" &&
    new URL("/", env.SIGNING_FRONTEND_URL ?? env.CLIENT_URL).href === `${localSigningOrigin}/`;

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
