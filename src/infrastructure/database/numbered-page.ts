import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "./prisma.js";

export function readNumberedPage<T>(
    first: number,
    requestedPage: number,
    count: (tx: Prisma.TransactionClient) => Promise<number>,
    find: (tx: Prisma.TransactionClient, skip: number) => Promise<T[]>,
) {
    return prisma.$transaction(async (tx) => {
        const totalCount = await count(tx);
        const lastPage = Math.max(1, Math.ceil(totalCount / first));
        const page = Math.min(requestedPage, lastPage);
        const records = await find(tx, (page - 1) * first);
        return { records, totalCount, pageInfo: { page, hasNextPage: page < lastPage, endCursor: null } };
    }, { isolationLevel: "RepeatableRead" });
}

type PageMetadata = { totalCount: bigint; pageNumber: bigint; lastPage: bigint };

// A single statement gives the count and page rows the same PostgreSQL snapshot.
// Keep the count and ordered fetch independently plannable so the fetch can use its index.
export async function readCreatedAtNumberedPage<T extends { id: string }>({
    table, filter, projection, first, requestedPage, ascending,
}: {
    table: Prisma.Sql;
    filter: Prisma.Sql;
    projection: Prisma.Sql;
    first: number;
    requestedPage: number;
    ascending: boolean;
}) {
    const direction = ascending ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const rows = await prisma.$queryRaw<(PageMetadata & (T | { id: null }))[]>`
        WITH matching AS NOT MATERIALIZED (
            SELECT id, created_at FROM ${table} WHERE ${filter}
        ), totals AS (
            SELECT count(*) AS total FROM matching
        ), limits AS (
            SELECT total, greatest(1, (total + ${first}::int - 1) / ${first}::int) AS last_page
            FROM totals
        ), bounds AS (
            SELECT *, least(${requestedPage}::bigint, last_page) AS page_number FROM limits
        )
        SELECT bounds.total AS "totalCount", bounds.page_number AS "pageNumber",
               bounds.last_page AS "lastPage", ${projection}
        FROM bounds
        LEFT JOIN LATERAL (
            SELECT id, created_at FROM matching
            ORDER BY created_at ${direction}, id ${direction}
            LIMIT ${first}::int
            OFFSET (SELECT (page_number - 1) * ${first}::int FROM bounds)
        ) AS page_rows ON TRUE
        LEFT JOIN ${table} AS record ON record.id = page_rows.id
        ORDER BY page_rows.created_at ${direction}, page_rows.id ${direction}
    `;
    const { totalCount, pageNumber, lastPage } = rows[0];
    const records = rows.flatMap(({ totalCount: _total, pageNumber: _page, lastPage: _last, ...row }) =>
        row.id === null ? [] : [row as unknown as T]);
    return {
        records,
        totalCount: Number(totalCount),
        pageInfo: { page: Number(pageNumber), hasNextPage: pageNumber < lastPage, endCursor: null },
    };
}
