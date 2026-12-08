import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
    envelope: { findMany: vi.fn() },
}));

vi.mock("../../infrastructure/database/prisma.js", () => ({
    prisma: prismaMock,
}));

import { envelopeRepository } from "./envelope.repository.js";

describe("envelope list repository", () => {
    beforeEach(() => {
        prismaMock.envelope.findMany.mockReset().mockResolvedValue([]);
    });

    it("uses one projected keyset query for both small and larger pages", async () => {
        await envelopeRepository.listOwnedEnvelopes("owner-id", {}, 10);
        await envelopeRepository.listOwnedEnvelopes("owner-id", {}, 50);

        expect(prismaMock.envelope.findMany).toHaveBeenCalledTimes(2);
        expect(prismaMock.envelope.findMany.mock.calls[0][0]).toMatchObject({
            take: 11,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        expect(prismaMock.envelope.findMany.mock.calls[1][0]).toMatchObject({
            take: 51,
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        expect(prismaMock.envelope.findMany.mock.calls[1][0].select)
            .not.toHaveProperty("revisions");
    });

    it("keeps the owner and creation date predicates when paging oldest first", async () => {
        const createdFrom = "2026-12-07T00:00:00.000Z";
        const createdBefore = "2026-12-08T00:00:00.000Z";
        const createdAt = new Date("2026-12-07T08:00:00.000Z");
        await envelopeRepository.listOwnedEnvelopes("owner-id", {
            status: "DRAFT", sort: "OLDEST", createdFrom, createdBefore,
        }, 12, { id: "envelope-id", createdAt, filterHash: "hash" });

        expect(prismaMock.envelope.findMany).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            where: {
                creatorId: "owner-id",
                deletedAt: null,
                status: "DRAFT",
                createdAt: { gte: new Date(createdFrom), lt: new Date(createdBefore) },
                OR: [{ createdAt: { gt: createdAt } }, { createdAt, id: { gt: "envelope-id" } }],
            },
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: 13,
        }));
    });
});
