import { beforeEach, describe, expect, it, vi } from "vitest";

const outbox = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn() }));
vi.mock("../database/prisma.js", () => ({ prisma: { outboxEvent: outbox, pdfGenerationJob: { fields: { maxAttempts: {} } } } }));

import { dispatchDueJobs } from "./job-dispatcher.js";

const id = "384b37c5-0526-4807-8196-2858557247fa";
beforeEach(() => {
    vi.resetAllMocks();
    outbox.findMany.mockResolvedValue([{ id, lockedAt: null }]);
});

describe("durable job dispatch", () => {
    it("publishes once when two dispatchers see the same job", async () => {
        outbox.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
        const queue = { publish: vi.fn().mockResolvedValue(undefined) };
        await Promise.all([dispatchDueJobs(queue, { emailId: id }), dispatchDueJobs(queue, { emailId: id })]);
        expect(queue.publish).toHaveBeenCalledExactlyOnceWith({ version: 1, type: "EMAIL", jobId: id });
    });

    it("releases the reservation after failed publication so the job can be dispatched again", async () => {
        outbox.updateMany.mockResolvedValue({ count: 1 });
        const queue = { publish: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(undefined) };
        await expect(dispatchDueJobs(queue, { emailId: id })).resolves.toEqual({ published: 0, failed: 1 });
        expect(outbox.updateMany).toHaveBeenLastCalledWith({
            where: { id, lockedAt: expect.any(Date) }, data: { lockedAt: null },
        });
        await expect(dispatchDueJobs(queue, { emailId: id })).resolves.toEqual({ published: 1, failed: 0 });
    });
});

