import { z } from "zod";

export const RECONCILIATION_JOB_ID = "00000000-0000-4000-8000-000000000001";

const common = { version: z.literal(1), correlationId: z.uuid().optional() };
export const jobMessageSchema = z.discriminatedUnion("type", [
    z.strictObject({ ...common, type: z.literal("EMAIL"), jobId: z.uuid() }),
    z.strictObject({ ...common, type: z.literal("PDF"), jobId: z.uuid() }),
    z.strictObject({ ...common, type: z.literal("RECONCILE"), jobId: z.literal(RECONCILIATION_JOB_ID) }),
]);

export type JobMessage = z.infer<typeof jobMessageSchema>;
export type JobType = JobMessage["type"];

const paths: Record<JobType, string> = {
    EMAIL: "/api/internal/jobs/email",
    PDF: "/api/internal/jobs/pdf",
    RECONCILE: "/api/internal/jobs/reconcile",
};

export const jobPath = (type: JobType): string => paths[type];

export interface QueueProvider {
    publish(message: JobMessage): Promise<void>;
}

/** The standalone workflow worker already polls durable PostgreSQL rows. */
export class LocalQueueAdapter implements QueueProvider {
    async publish(): Promise<void> {}
}

