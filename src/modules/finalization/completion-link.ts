import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import { AppError } from "../../common/errors/app.error.js";
import { env } from "../../config/env.js";

const LINK_TTL_SECONDS = 7 * 24 * 60 * 60;

const completionClaimsSchema = z.strictObject({
    version: z.literal(1),
    envelopeId: z.uuid(),
    revisionId: z.uuid(),
    targetType: z.enum(["CREATOR", "RECIPIENT"]),
    targetId: z.uuid(),
    expiresAt: z.number().int().positive(),
});

export type CompletionLinkClaims = z.infer<typeof completionClaimsSchema>;

export const createCompletionAccessToken = (input: {
    envelopeId: string;
    revisionId: string;
    targetType: CompletionLinkClaims["targetType"];
    targetId: string;
    completedAt: Date;
}): { token: string; expiresAt: Date } => {
    const expiresAt = new Date(input.completedAt.getTime() + LINK_TTL_SECONDS * 1000);
    const claims = completionClaimsSchema.parse({
        version: 1,
        envelopeId: input.envelopeId,
        revisionId: input.revisionId,
        targetType: input.targetType,
        targetId: input.targetId,
        expiresAt: Math.floor(expiresAt.getTime() / 1000),
    });
    const encodedClaims = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
    const signature = createHmac("sha256", signingKey())
        .update(encodedClaims)
        .digest("base64url");

    return { token: `${encodedClaims}.${signature}`, expiresAt };
};

export const verifyCompletionAccessToken = (
    token: unknown,
    now = Date.now(),
): CompletionLinkClaims => {
    if (typeof token !== "string" || token.length > 2048) throw invalidLink();
    const [encodedClaims, encodedSignature, ...extra] = token.split(".");
    if (
        extra.length > 0 ||
        !encodedClaims ||
        !encodedSignature ||
        !/^[A-Za-z0-9_-]+$/.test(encodedClaims) ||
        !/^[A-Za-z0-9_-]+$/.test(encodedSignature)
    ) {
        throw invalidLink();
    }

    const expected = createHmac("sha256", signingKey())
        .update(encodedClaims)
        .digest();
    const supplied = Buffer.from(encodedSignature, "base64url");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        throw invalidLink();
    }

    let value: unknown;
    try {
        value = JSON.parse(Buffer.from(encodedClaims, "base64url").toString("utf8"));
    } catch {
        throw invalidLink();
    }
    const parsed = completionClaimsSchema.safeParse(value);
    if (!parsed.success || parsed.data.expiresAt * 1000 <= now) throw invalidLink();
    return parsed.data;
};

const signingKey = (): Buffer => {
    if (!env.INVITATION_ENCRYPTION_KEY) {
        throw new AppError(
            "Completion link signing is not configured",
            503,
            "SERVICE_UNAVAILABLE",
        );
    }
    return createHmac(
        "sha256",
        Buffer.from(env.INVITATION_ENCRYPTION_KEY, "hex"),
    ).update("zep-docx:completion-link:v1").digest();
};

const invalidLink = (): AppError =>
    new AppError("This completed-document link is invalid or expired", 401, "UNAUTHENTICATED");
