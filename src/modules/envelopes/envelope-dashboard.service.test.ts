import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
    $queryRaw: vi.fn(),
    template: { count: vi.fn() },
}));

vi.mock("../../infrastructure/database/prisma.js", () => ({ prisma }));

import { getEnvelopeDashboard } from "./envelope-dashboard.service.js";

describe("envelope dashboard", () => {
    beforeEach(() => {
        prisma.$queryRaw.mockReset().mockResolvedValue([]);
        prisma.template.count.mockReset().mockResolvedValue(0);
    });

    it("uses the authenticated owner and an inclusive UTC creation range", async () => {
        await getEnvelopeDashboard("owner-id", { from: "2026-12-07", through: "2026-12-08" });
        const [sql, ...parameters] = prisma.$queryRaw.mock.calls[0];
        expect(sql.join("?")).toContain("WHERE creator_id = ?::UUID AND deleted_at IS NULL");
        expect(parameters).toEqual(["owner-id", new Date("2026-12-07"), new Date("2026-12-09")]);
        expect(prisma.template.count).toHaveBeenCalledExactlyOnceWith({ where: { creatorId: "owner-id", deletedAt: null } });
    });

    it("fills empty dates and weights completion duration by sample count", async () => {
        prisma.$queryRaw.mockResolvedValue([
            { day: "2026-12-07", status: "COMPLETED", count: 2, sent: 2, completed: 2, durationSamples: 2, durationSeconds: 10800 },
            { day: "2026-12-09", status: "COMPLETED", count: 1, sent: 1, completed: 1, durationSamples: 1, durationSeconds: 10800 },
            { day: "2026-12-09", status: "DRAFT", count: 1, sent: 0, completed: 0, durationSamples: 0, durationSeconds: 0 },
        ]);
        const metrics = await getEnvelopeDashboard("owner-id", { from: "2026-12-07", through: "2026-12-09" });
        expect(metrics).toMatchObject({ total: 4, issued: 3, completed: 3, averageCompletionHours: 2, durationSamples: 3 });
        expect(metrics.days[1]).toEqual({ day: "2026-12-08", created: 0, sent: 0, completed: 0 });
        expect(metrics.statuses).toEqual([{ status: "COMPLETED", count: 3 }, { status: "DRAFT", count: 1 }]);
    });

    it("rejects reversed or oversized ranges before running queries", async () => {
        await expect(getEnvelopeDashboard("owner-id", { from: "2026-12-09", through: "2026-12-08" })).rejects.toThrow();
        await expect(getEnvelopeDashboard("owner-id", { from: "2025-12-07", through: "2026-12-09" })).rejects.toThrow();
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
});
