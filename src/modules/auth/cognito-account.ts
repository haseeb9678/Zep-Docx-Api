import { z } from "zod";
import { AppError } from "../../common/errors/app.error.js";
import type { prisma } from "../../infrastructure/database/prisma.js";
import { cognitoSubject, type CognitoAccessIdentity } from "./cognito-access-token.js";

const profileSchema = z.object({
    sub: z.string().regex(cognitoSubject),
    email: z.email().max(254).transform(email => email.toLowerCase()),
    email_verified: z.literal("true"),
    given_name: z.string().trim().min(1).max(100),
    family_name: z.string().trim().max(100).optional(),
});

// Attributes must come from Cognito after successful confirmation or verified sign-in.
// Request or ID token fields must never be passed to this boundary.
export async function provisionCognitoAccount(
    database: Pick<typeof prisma, "$transaction" | "authIdentity">,
    identity: Pick<CognitoAccessIdentity, "issuer" | "subject">,
    attributes: unknown,
    signInMethod?: "Google" | "Facebook",
) {
    const profile = profileSchema.safeParse(attributes);
    if (!profile.success || profile.data.sub !== identity.subject) {
        throw new AppError("A verified Cognito profile is required.", 403, "FORBIDDEN");
    }
    const key = {
        provider: "COGNITO" as const,
        provider_subject: `${identity.issuer}#${identity.subject}`,
    };
    const where = { provider_provider_subject: key };
    // Password authentication also runs on databases without social identity metadata.
    const select = { user: true } as const;
    const assertActive = <T extends { status: string; emailVerifiedAt: Date | null }>(user: T) => {
        if (user.status !== "ACTIVE" || !user.emailVerifiedAt) {
            throw new AppError("Account is unavailable.", 403, "FORBIDDEN");
        }
        return user;
    };

    try {
        return await database.$transaction(async transaction => {
            const existing = await transaction.authIdentity.findUnique({ where, select });
            if (existing) return assertActive(existing.user);
            const emailConflict = await transaction.user.findFirst({
                where: { email: { equals: profile.data.email, mode: "insensitive" } },
                select: { id: true },
            });
            if (emailConflict) {
                // At READ COMMITTED, another request can commit after the first identity read.
                const winner = await transaction.authIdentity.findUnique({ where, select });
                if (winner) return assertActive(winner.user);
                throw new AppError("Account provisioning could not be completed.", 409, "CONFLICT");
            }
            const created = await transaction.authIdentity.create({
                data: {
                    ...key,
                    ...(signInMethod ? { signInMethod } : {}),
                    user: {
                        create: {
                            email: profile.data.email,
                            firstName: profile.data.given_name,
                            lastName: profile.data.family_name || null,
                            emailVerifiedAt: new Date(),
                            role: "USER",
                            status: "ACTIVE",
                        },
                    },
                },
                select,
            });
            return created.user;
        });
    } catch (error) {
        if (typeof error !== "object" || !error || !("code" in error) || error.code !== "P2002") throw error;
        // A concurrent first login can win the unique identity insert. An
        // existing email with no matching identity must remain unlinked.
        const winner = await database.authIdentity.findUnique({ where, select });
        if (winner) return assertActive(winner.user);
        throw new AppError("Account provisioning could not be completed.", 409, "CONFLICT");
    }
}
