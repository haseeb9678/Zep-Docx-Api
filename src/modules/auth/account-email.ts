import { z } from "zod";
import { env } from "../../config/env.js";
import { dispatchCommittedJobs } from "../../common/jobs/job-dispatch.js";
import { encryptInvitationPayload } from "../../common/security/invitation-crypto.js";
import type { Prisma } from "../../generated/prisma/client.js";

export const accountEmailSchema = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("WELCOME") }),
    z.object({ kind: z.literal("PASSWORD_CHANGED"), at: z.iso.datetime() }),
    z.object({ kind: z.literal("LOGIN"), at: z.iso.datetime(), ipAddress: z.string(), userAgent: z.string().max(500) }),
    z.object({ kind: z.literal("OTP"), code: z.string().regex(/^\d{6}$/), tokenId: z.uuid(), expiresInMinutes: z.number().int().positive(), purpose: z.enum(["reset", "verify", "change"]).optional() }),
    z.object({ kind: z.enum(["VERIFY", "RESET"]), token: z.string(), tokenId: z.uuid(), expiresInMinutes: z.number().int().positive() }),
]);

export type AccountEmail = z.infer<typeof accountEmailSchema>;
export const queueAccountEmails = () => env.EMAIL_DELIVERY_MODE !== "none" &&
    (env.EMAIL_DELIVERY_MODE === "ses" || env.JOB_PROVIDER !== "local");

export const stageAccountEmail = async (
    tx: Prisma.TransactionClient, userId: string, message: AccountEmail,
): Promise<string | null> => {
    if (!queueAccountEmails()) return null;
    const row = await tx.outboxEvent.create({
        data: {
            eventType: "ACCOUNT_EMAIL_REQUESTED",
            aggregateType: "Account",
            aggregateId: userId,
            payload: { encrypted: encryptInvitationPayload(message) },
        },
        select: { id: true },
    });
    return row.id;
};

export const dispatchAccountEmail = async (emailId?: string | null): Promise<void> => {
    if (emailId) await dispatchCommittedJobs({ emailId });
};

