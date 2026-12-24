import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../common/errors/app.error.js";

const mocks = vi.hoisted(() => ({
    outboxEvent: { findMany: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
    fileAsset: { updateMany: vi.fn() }, verify: vi.fn(), confirm: vi.fn(), transaction: vi.fn(), $queryRaw: vi.fn(),
}));
vi.mock("../infrastructure/database/prisma.js", () => ({ prisma: { ...mocks, $transaction: mocks.transaction } }));
vi.mock("../modules/files/file.service.js", () => ({ fileService: { verifyUpload: mocks.verify, confirmUpload: mocks.confirm } }));
import { dispatchFileVerifications, processFileVerification, recoverUnscheduledFileVerifications } from "./file-verification.worker.js";

const id = "82c3d20e-f51f-4565-8529-6da4c145bc47";
const ownerId = "15bd59b8-e132-4636-9558-1fa893b14044";
const row = { id, aggregateId: id, updatedAt: new Date(), lockedAt: null, lockToken: null,
    createdAt: new Date(), attempts: 1, payload: { ownerId, versionId: "v1", eTag: '"etag"' } };

describe("durable file verification", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        let token = "";
        mocks.outboxEvent.updateMany.mockImplementation(async ({ data }) => {
            if (data.lockToken) token = data.lockToken;
            return { count: 1 };
        });
        mocks.outboxEvent.findUniqueOrThrow.mockImplementation(async () => ({ ...row, lockToken: token }));
        mocks.transaction.mockImplementation(async fn => fn(mocks));
        mocks.fileAsset.updateMany.mockResolvedValue({ count: 1 });
    });

    it("atomically claims work and passes the pinned source to verification", async () => {
        await processFileVerification(id);
        expect(mocks.verify).toHaveBeenCalledWith(ownerId, id, id, expect.any(String), "v1", '"etag"', expect.any(AbortSignal), {});
        expect(mocks.outboxEvent.updateMany.mock.calls[0][0]).toMatchObject({ where: { id,
            OR: expect.arrayContaining([expect.objectContaining({ status: "PROCESSING" })]) },
            data: { status: "PROCESSING", attempts: { increment: 1 } } });
    });

    it("ignores duplicate queue deliveries while the lease is held", async () => {
        mocks.outboxEvent.updateMany.mockResolvedValue({ count: 0 });
        await Promise.all([processFileVerification(id), processFileVerification(id)]);
        expect(mocks.verify).not.toHaveBeenCalled();
    });

    it("requeues interrupted or transient failures with backoff without re-uploading", async () => {
        mocks.verify.mockRejectedValue(new Error("connection reset"));
        await processFileVerification(id);
        expect(mocks.outboxEvent.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
            where: expect.objectContaining({ lockToken: expect.any(String) }),
            data: expect.objectContaining({ status: "PENDING", lockedAt: null, lockToken: null, availableAt: expect.any(Date) }),
        }));
        expect(mocks.fileAsset.updateMany).not.toHaveBeenCalled();
    });

    it("marks invalid PDFs FAILED under the same outbox lease", async () => {
        mocks.verify.mockRejectedValue(new AppError("Invalid PDF", 400, "BAD_USER_INPUT"));
        await processFileVerification(id);
        expect(mocks.fileAsset.updateMany).toHaveBeenCalledWith({ where: { id, status: "UPLOADED", deletedAt: null }, data: { status: "FAILED" } });
    });

    it("never lets an expired worker change file status", async () => {
        mocks.verify.mockImplementation(async () => {
            mocks.outboxEvent.updateMany.mockResolvedValue({ count: 0 });
            throw new AppError("Invalid PDF", 400, "BAD_USER_INPUT");
        });
        await processFileVerification(id);
        expect(mocks.fileAsset.updateMany).not.toHaveBeenCalled();
    });

    it("terminates an exhausted interrupted job", async () => {
        mocks.outboxEvent.findUniqueOrThrow.mockImplementation(async () => ({ ...row, attempts: 6,
            lockToken: mocks.outboxEvent.updateMany.mock.calls[0][0].data.lockToken }));
        await processFileVerification(id);
        expect(mocks.verify).not.toHaveBeenCalled();
        expect(mocks.fileAsset.updateMany).toHaveBeenCalled();
    });

    it("retains durable work and releases dispatch reservation when queue publication fails", async () => {
        mocks.outboxEvent.findMany.mockResolvedValueOnce([]).mockResolvedValue([row]);
        const publish = vi.fn().mockRejectedValue(new Error("queue unavailable"));
        await expect(dispatchFileVerifications({ publish })).resolves.toEqual({ published: 0, failed: 1 });
        expect(mocks.outboxEvent.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { lockedAt: null } }));
        expect(mocks.fileAsset.updateMany).not.toHaveBeenCalled();
    });

    it("reconciles jobs beyond the recovery deadline before temporary-object expiration", async () => {
        mocks.outboxEvent.findMany.mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
        const publish = vi.fn();
        await dispatchFileVerifications({ publish });
        expect(mocks.fileAsset.updateMany).toHaveBeenCalledWith({ where: { id, status: "UPLOADED", deletedAt: null }, data: { status: "FAILED" } });
        expect(publish).not.toHaveBeenCalled();
    });

    it("recovers an interrupted pre-release confirmation with no durable job", async () => {
        mocks.$queryRaw.mockResolvedValue([{ id, ownerId, updatedAt: new Date(0), uploadExpiresAt: new Date(Date.now() + 60_000) }]);
        await recoverUnscheduledFileVerifications();
        expect(mocks.fileAsset.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: "PENDING" } }));
        expect(mocks.confirm).toHaveBeenCalledWith(ownerId, id);
    });
});
