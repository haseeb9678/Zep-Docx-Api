import { z } from "zod";

const common = { version: z.literal(1), correlationId: z.uuid().optional() };
export const jobMessageSchema = z.discriminatedUnion("type", [
    z.strictObject({ ...common, type: z.literal("FILE"), jobId: z.uuid() }),
    z.strictObject({ ...common, type: z.literal("EMAIL"), jobId: z.uuid() }),
    z.strictObject({ ...common, type: z.literal("PDF"), jobId: z.uuid() }),
]);

export type JobMessage = z.infer<typeof jobMessageSchema>;

export interface QueueProvider {
    publish(message: JobMessage): Promise<void>;
}
