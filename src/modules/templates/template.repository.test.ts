import { expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../../infrastructure/database/prisma.js", () => ({ prisma: { $queryRaw: query } }));

import { templateRepository } from "./template.repository.js";

it("reads the filtered count and numbered rows in the same statement", async () => {
    query.mockResolvedValue([{ id: "template", recipientCount: 3, totalCount: 17n, pageNumber: 2n, lastPage: 2n }]);
    await expect(templateRepository.listOwnedPage("owner", { status: "ACTIVE", search: "Agreement", sort: "OLDEST" }, 10, 2))
        .resolves.toEqual({ records: [{ id: "template", _count: { recipients: 3 } }], totalCount: 17,
            pageInfo: { page: 2, hasNextPage: false, endCursor: null } });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]).toEqual(expect.arrayContaining([
        expect.objectContaining({ values: ["owner", "ACTIVE", "%Agreement%", "%Agreement%"] }),
        expect.objectContaining({ text: "ASC" }),
    ]));
});

it("preserves the count and page metadata when there are no template rows", async () => {
    query.mockResolvedValue([{ id: null, recipientCount: 0, totalCount: 0n, pageNumber: 1n, lastPage: 1n }]);
    await expect(templateRepository.listOwnedPage("owner", { sort: "NEWEST" }, 10, 50))
        .resolves.toEqual({ records: [], totalCount: 0, pageInfo: { page: 1, hasNextPage: false, endCursor: null } });
});
