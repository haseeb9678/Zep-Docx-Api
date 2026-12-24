import { z } from "zod";
import { prisma } from "../../infrastructure/database/prisma.js";
import type { EnvelopeStatus } from "../../generated/prisma/enums.js";

const dayMs = 86_400_000;
const dashboardRange = z.strictObject({ from: z.iso.date(), through: z.iso.date() })
    .refine(({ from, through }) => {
        const days = (Date.parse(through) - Date.parse(from)) / dayMs;
        return days >= 0 && days < 366;
    }, { message: "Select a date range of up to 366 days" });

type DailyStatusRow = {
    day: string;
    status: EnvelopeStatus;
    count: number;
    sent: number;
    completed: number;
    durationSamples: number;
    durationSeconds: number;
};

const emptyCounts = () => ({ created: 0, drafts: 0, awaiting: 0, completed: 0, declined: 0 });

function addCounts(counts: ReturnType<typeof emptyCounts>, row: DailyStatusRow) {
    counts.created += row.count;
    counts.completed += row.completed;
    if (row.status === "DRAFT") counts.drafts += row.count;
    if (row.status === "SENT" || row.status === "IN_PROGRESS") counts.awaiting += row.count;
    if (row.status === "DECLINED") counts.declined += row.count;
}

export const getEnvelopeDashboard = async (ownerId: string, input: unknown) => {
    const { from, through } = dashboardRange.parse(input);
    const start = new Date(from);
    const end = new Date(Date.parse(through) + dayMs);
    const previousStart = new Date(2 * start.valueOf() - end.valueOf());
    const rows = await prisma.$queryRaw<({ templateCount: number } & (DailyStatusRow | { day: null }))[]>`
        WITH days AS (
            SELECT TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
                status, COUNT(*)::INT AS count,
                COUNT(sent_at)::INT AS sent, COUNT(completed_at)::INT AS completed,
                COUNT(*) FILTER (WHERE completed_at >= sent_at)::INT AS "durationSamples",
                COALESCE(SUM(EXTRACT(EPOCH FROM (completed_at - sent_at)))
                    FILTER (WHERE completed_at >= sent_at), 0)::DOUBLE PRECISION AS "durationSeconds"
            FROM public.envelopes
            WHERE creator_id = ${ownerId}::UUID AND deleted_at IS NULL
                AND created_at >= ${previousStart} AND created_at < ${end}
            GROUP BY 1, 2
        ), template_total AS (
            SELECT count(*)::int AS "templateCount"
            FROM public.templates WHERE creator_id = ${ownerId}::UUID AND deleted_at IS NULL
        )
        SELECT template_total."templateCount", days.*
        FROM template_total LEFT JOIN days ON TRUE
        ORDER BY days.day, days.status
    `;
    const templateCount = rows[0].templateCount;
    const byStatus = new Map<EnvelopeStatus, number>();
    const byDay = new Map<string, ReturnType<typeof emptyCounts> & { day: string; sent: number }>();
    const previous = emptyCounts();
    let total = 0, issued = 0, completed = 0, durationSamples = 0, durationSeconds = 0;
    for (let time = start.valueOf(); time < end.valueOf(); time += dayMs) {
        const day = new Date(time).toISOString().slice(0, 10);
        byDay.set(day, { day, sent: 0, ...emptyCounts() });
    }
    for (const row of rows) {
        if (row.day === null) continue;
        const entry = byDay.get(row.day);
        if (!entry) {
            if (row.day < from) addCounts(previous, row);
            continue;
        }
        addCounts(entry, row);
        entry.sent += row.sent;
        byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + row.count);
        total += row.count;
        issued += row.sent;
        completed += row.completed;
        durationSamples += row.durationSamples;
        durationSeconds += row.durationSeconds;
    }
    return {
        total, issued, completed, templateCount, durationSamples,
        averageCompletionHours: durationSamples ? durationSeconds / durationSamples / 3600 : null,
        statuses: Array.from(byStatus, ([status, count]) => ({ status, count })),
        days: Array.from(byDay.values()),
        previous,
    };
};

