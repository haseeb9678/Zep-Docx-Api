import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app.error.js";
import type { Prisma } from "../../generated/prisma/client.js";

export const localDocumentEmailEvent = "LOCAL_DOCUMENT_EMAIL_AUTHORIZED";
export const productionEmailAggregate = "EnvelopeRevision";
export const developmentEmailAggregate = "DevelopmentEnvelopeRevision";

export const signingFrontendUrl = () => new URL(env.SIGNING_FRONTEND_URL ?? env.CLIENT_URL);

export const isDevelopmentDocumentEmail = () => env.NODE_ENV === "development";

export const publicSigningOrigin = () => {
    const url = signingFrontendUrl();
    return url.protocol === "https:" &&
        /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname) &&
        !/(?:^|\.)(?:localhost|local|test|example|invalid|internal)$/i.test(url.hostname) ? url.origin : undefined;
};

export function documentEmailTarget() {
    return isDevelopmentDocumentEmail()
        ? { aggregateType: developmentEmailAggregate, payload: { deliveryOrigin: signingFrontendUrl().origin } }
        : { aggregateType: productionEmailAggregate, payload: {} };
}

export function requireDocumentEmailReady() {
    if (env.DOCUMENT_EMAIL_READY === false) {
        throw new AppError("Document email is temporarily unavailable.", 503, "SERVICE_UNAVAILABLE");
    }
    if (isDevelopmentDocumentEmail() && env.EMAIL_PROVIDER === "ses" &&
        (!env.SIGNING_FRONTEND_URL || !publicSigningOrigin())) {
        throw new AppError("Set SIGNING_FRONTEND_URL to the public HTTPS frontend for this local API before sending invitations.", 503, "SERVICE_UNAVAILABLE");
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
