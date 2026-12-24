import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
    $queryRaw: vi.fn(),
}));

vi.mock("../../infrastructure/database/prisma.js", () => ({ prisma }));

import { getEnvelopeDashboard } from "./envelope-dashboard.service.js";

describe("envelope dashboard", () => {
    beforeEach(() => {
        prisma.$queryRaw.mockReset().mockResolvedValue([{ day: null, templateCount: 5 }]);
    });

    it("queries the authenticated owner's current and preceding equal-length UTC ranges", async () => {
        const metrics = await getEnvelopeDashboard("owner-id", { from: "2026-12-07", through: "2026-12-08" });
        const [sql, ...parameters] = prisma.$queryRaw.mock.calls[0];
        expect(sql.join("?")).toContain("WHERE creator_id = ?::UUID AND deleted_at IS NULL");
        expect(sql.join("?")).toContain("FROM public.templates WHERE creator_id = ?::UUID AND deleted_at IS NULL");
        expect(parameters).toEqual(["owner-id", new Date("2026-12-05"), new Date("2026-12-09"), "owner-id"]);
        expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
        expect(metrics).toMatchObject({ templateCount: 5, total: 0, statuses: [] });
    });

    it("fills empty dates and weights completion duration by sample count", async () => {
        prisma.$queryRaw.mockResolvedValue([
            { day: "2026-12-04", status: "DRAFT", count: 3, sent: 0, completed: 0, durationSamples: 0, durationSeconds: 0 },
            { day: "2026-12-05", status: "SENT", count: 2, sent: 2, completed: 0, durationSamples: 0, durationSeconds: 0 },
            { day: "2026-12-05", status: "IN_PROGRESS", count: 1, sent: 1, completed: 0, durationSamples: 0, durationSeconds: 0 },
            { day: "2026-12-06", status: "DECLINED", count: 1, sent: 1, completed: 0, durationSamples: 0, durationSeconds: 0 },
            { day: "2026-12-06", status: "COMPLETED", count: 1, sent: 1, completed: 1, durationSamples: 1, durationSeconds: 36000 },
            { day: "2026-12-07", status: "COMPLETED", count: 2, sent: 2, completed: 2, durationSamples: 2, durationSeconds: 10800 },
            { day: "2026-12-09", status: "COMPLETED", count: 1, sent: 1, completed: 1, durationSamples: 1, durationSeconds: 10800 },
            { day: "2026-12-09", status: "DRAFT", count: 1, sent: 0, completed: 0, durationSamples: 0, durationSeconds: 0 },
        ].map(row => ({ ...row, templateCount: 4 })));
        const metrics = await getEnvelopeDashboard("owner-id", { from: "2026-12-07", through: "2026-12-09" });
        expect(metrics).toMatchObject({ total: 4, issued: 3, completed: 3, averageCompletionHours: 2, durationSamples: 3 });
        expect(metrics.previous).toEqual({ created: 8, drafts: 3, awaiting: 3, completed: 1, declined: 1 });
        expect(metrics.days[1]).toEqual({
            day: "2026-12-08", created: 0, sent: 0, completed: 0, drafts: 0, awaiting: 0, declined: 0,
        });
        expect(metrics.days[2]).toMatchObject({ created: 2, completed: 1, drafts: 1 });
        expect(metrics.statuses).toEqual([{ status: "COMPLETED", count: 3 }, { status: "DRAFT", count: 1 }]);
    });

    it("rejects reversed or oversized ranges before running queries", async () => {
        await expect(getEnvelopeDashboard("owner-id", { from: "2026-12-09", through: "2026-12-08" })).rejects.toThrow();
        await expect(getEnvelopeDashboard("owner-id", { from: "2025-12-07", through: "2026-12-09" })).rejects.toThrow();
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });
});
