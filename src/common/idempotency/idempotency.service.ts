import { createHash } from "node:crypto";

import { AppError } from "../errors/app.error.js";
import { idempotencyKeySchema } from "./idempotency.validation.js";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import type { Prisma as PrismaTypes } from "../../generated/prisma/client.js";
import { dispatchCommittedJobs } from "../jobs/job-dispatch.js";

const RETENTION_MS = 24 * 60 * 60 * 1000;

interface IdempotentResult<T> {
    resourceId: string;
    responseStatus: number;
    responseBody: T;
}

interface IdempotentOperation<T> {
    userId?: string;
    recipientActorId?: string;
    operation: string;
    dispatchEnvelopeId?: string;
    key: unknown;
    request: unknown;
    parseResponse: (value: unknown) => T;
    execute: (
        tx: PrismaTypes.TransactionClient
    ) => Promise<IdempotentResult<T>>;
}

export const executeIdempotentOperation = async <T>(
    input: IdempotentOperation<T>
): Promise<T> => {
    const result = await persistIdempotentOperation(input);
    if (input.dispatchEnvelopeId) await dispatchCommittedJobs({ envelopeId: input.dispatchEnvelopeId });
    return result;
};

const persistIdempotentOperation = async <T>(
    input: IdempotentOperation<T>
): Promise<T> => {
    const key = idempotencyKeySchema.parse(input.key);
    const requestHash = createHash("sha256")
        .update(JSON.stringify(input.request))
        .digest("hex");
    const now = new Date();
    const expiresAt = new Date(now.getTime() + RETENTION_MS);

    try {
        return await prisma.$transaction(async (tx) => {
            const existing = input.recipientActorId
                ? await tx.idempotencyKey.findUnique({
                    where: {
                        recipientActorId_operation_key: {
                            recipientActorId: input.recipientActorId,
                            operation: input.operation,
                            key,
                        },
                    },
                })
                : await tx.idempotencyKey.findUnique({
                    where: {
                        userId_operation_key: {
                            userId: input.userId!,
                            operation: input.operation,
                            key,
                        },
                    },
                });

            let idempotencyId: string;
            if (existing && existing.expiresAt > now) {
                return replay<T>(existing, requestHash, input.parseResponse);
            }

            if (existing) {
                const replaced = await tx.idempotencyKey.updateMany({
                    where: { id: existing.id, expiresAt: { lte: now } },
                    data: {
                        requestHash,
                        status: "PROCESSING",
                        resourceId: null,
                        responseStatus: null,
                        responseBody: Prisma.DbNull,
                        expiresAt,
                    },
                });
                if (replaced.count !== 1) {
                    const winner = input.recipientActorId
                        ? await tx.idempotencyKey.findUnique({
                            where: {
                                recipientActorId_operation_key: {
                                    recipientActorId: input.recipientActorId,
                                    operation: input.operation,
                                    key,
                                },
                            },
                        })
                        : await tx.idempotencyKey.findUnique({
                            where: {
                                userId_operation_key: {
                                    userId: input.userId!,
                                    operation: input.operation,
                                    key,
                                },
                            },
                        });
                    if (winner && winner.expiresAt > now) {
                        return replay<T>(winner, requestHash, input.parseResponse);
                    }
                    throw idempotencyConflict();
                }
                idempotencyId = existing.id;
            } else {
                const created = await tx.idempotencyKey.create({
                    data: {
                        ...(input.userId && { userId: input.userId }),
                        ...(input.recipientActorId && {
                            recipientActorId: input.recipientActorId,
                        }),
                        operation: input.operation,
                        key,
                        requestHash,
                        status: "PROCESSING",
                        expiresAt,
                    },
                    select: { id: true },
                });
                idempotencyId = created.id;
            }

            const result = await input.execute(tx);
            const responseBody = JSON.parse(
                JSON.stringify(result.responseBody)
            ) as PrismaTypes.InputJsonValue;
            await tx.idempotencyKey.update({
                where: { id: idempotencyId },
                data: {
                    status: "COMPLETED",
                    resourceId: result.resourceId,
                    responseStatus: result.responseStatus,
                    responseBody,
                },
            });
            return result.responseBody;
        }, {
            maxWait: 5_000,
            timeout: 10_000,
        });
    } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const existing = input.recipientActorId
            ? await prisma.idempotencyKey.findUnique({
                where: {
                    recipientActorId_operation_key: {
                        recipientActorId: input.recipientActorId,
                        operation: input.operation,
                        key,
                    },
                },
            })
            : await prisma.idempotencyKey.findUnique({
                where: {
                    userId_operation_key: {
                        userId: input.userId!,
                        operation: input.operation,
                        key,
                    },
                },
            });
        if (!existing) throw error;
        return replay<T>(existing, requestHash, input.parseResponse);
    }
};

const replay = <T>(
    record: {
        requestHash: string;
        status: string;
        resourceId: string | null;
        responseBody: unknown;
        expiresAt: Date;
    },
    requestHash: string,
    parseResponse: (value: unknown) => T
): T => {
    if (record.requestHash !== requestHash) throw idempotencyConflict();
    if (
        record.status !== "COMPLETED" ||
        !record.resourceId ||
        record.responseBody === null ||
        record.expiresAt <= new Date()
    ) {
        throw new AppError(
            "An operation with this idempotency key is still in progress",
            409,
            "CONFLICT"
        );
    }
    return parseResponse(record.responseBody);
};

const isUniqueViolation = (error: unknown): boolean =>
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002";

const idempotencyConflict = (): AppError =>
    new AppError(
        "Idempotency key was already used with a different request",
        409,
        "CONFLICT"
    );
