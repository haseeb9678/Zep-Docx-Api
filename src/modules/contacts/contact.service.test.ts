import { beforeEach, describe, expect, it, vi } from "vitest";

const contact = vi.hoisted(() => ({
    create: vi.fn(), update: vi.fn(), deleteMany: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(),
}));
const createAudit = vi.hoisted(() => vi.fn());
vi.mock("../../infrastructure/database/prisma.js", () => {
    const tx = { contact, auditEvent: { create: createAudit } };
    return { prisma: { ...tx, $transaction: (run: (client: typeof tx) => unknown) => run(tx) } };
});

import { contactService } from "./contact.service.js";

const id = "13000000-0000-4000-8000-000000000001";
const ownerId = "13000000-0000-4000-8000-000000000002";
const stranger = "13000000-0000-4000-8000-000000000003";
const date = new Date("2026-12-09T12:00:00Z");
const record = { id, firstName: "Alice", lastName: "Zhang", email: "alice@example.test", company: "Example",
    phone: null, jobTitle: null, notes: null, ownerId, updatedAt: date, createdAt: date };

describe("personal contacts", () => {
    beforeEach(() => vi.resetAllMocks());

    it("normalizes email, scopes uniqueness by owner and rejects mass assignment", async () => {
        contact.create.mockResolvedValueOnce(record).mockRejectedValueOnce({ code: "P2002" });
        const input = { firstName: " Alice ", email: " ALICE@example.test " };
        await expect(contactService.create(ownerId, input)).resolves.toMatchObject({ id, firstName: "Alice", email: "alice@example.test" });
        expect(contact.create).toHaveBeenCalledWith({ data: expect.objectContaining({ ownerId, email: "alice@example.test" }) });
        await expect(contactService.create(ownerId, input)).rejects.toMatchObject({ statusCode: 409 });
        await expect(contactService.create(ownerId, { ...input, ownerId: stranger })).rejects.toThrow();
        expect(contact.create).toHaveBeenCalledTimes(2);
        expect(createAudit).toHaveBeenCalledTimes(1);
        expect(createAudit.mock.calls[0][0].data).toMatchObject({ actorUserId: ownerId, entityId: id, eventType: "CONTACT_CREATED" });
        expect(JSON.stringify(createAudit.mock.calls[0])).not.toContain("alice@example.test");
    });

    it("searches by name, email and company within owner scope and uses a filter-bound cursor", async () => {
        contact.findMany.mockResolvedValue([record, { ...record, firstName: "Alison" }]);
        const first = await contactService.list(ownerId, { search: "Ali Example", first: 1 });
        expect(first.items).toHaveLength(1);
        expect(first.pageInfo.hasNextPage).toBe(true);
        expect(contact.findMany).toHaveBeenCalledWith({
            where: { ownerId, AND: expect.arrayContaining([{ OR: expect.arrayContaining([
                { firstName: { contains: "Ali", mode: "insensitive" } },
                { email: { contains: "Ali", mode: "insensitive" } },
                { company: { contains: "Ali", mode: "insensitive" } },
            ]) }]) },
            orderBy: [{ firstName: "asc" }, { id: "asc" }], take: 2,
        });
        await contactService.list(ownerId, { search: "Ali Example", first: 1, after: first.pageInfo.endCursor });
        expect(contact.findMany.mock.calls[1][0].where.AND).toContainEqual({
            OR: [{ firstName: { gt: "Alice" } }, { firstName: "Alice", id: { gt: id } }],
        });
        await expect(contactService.list(ownerId, { search: "else", after: first.pageInfo.endCursor })).rejects.toMatchObject({ statusCode: 400 });
    });

    it("scopes detail reads, updates and deletes to the current user", async () => {
        contact.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(record);
        contact.update.mockRejectedValueOnce({ code: "P2025" }).mockResolvedValueOnce({ ...record, phone: "123" });
        contact.deleteMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
        await expect(contactService.get(stranger, id)).rejects.toMatchObject({ statusCode: 404 });
        await expect(contactService.update(stranger, id, { phone: "123" })).rejects.toMatchObject({ statusCode: 404 });
        await expect(contactService.remove(stranger, id)).rejects.toMatchObject({ statusCode: 404 });
        for (const operation of [contact.findFirst, contact.update, contact.deleteMany]) {
            expect(operation.mock.calls[0][0].where).toEqual({ id, ownerId: stranger });
        }
        await expect(contactService.get(ownerId, id)).resolves.toMatchObject({ id });
        await expect(contactService.update(ownerId, id, { phone: "123" })).resolves.toMatchObject({ phone: "123" });
        await expect(contactService.remove(ownerId, id)).resolves.toBe(true);
        expect(createAudit.mock.calls.map(([event]) => event.data.eventType)).toEqual(["CONTACT_UPDATED", "CONTACT_DELETED"]);
    });

    it("counts only matching contacts and clamps numbered pages using the same filter", async () => {
        contact.count.mockResolvedValue(21);
        contact.findMany.mockResolvedValue([record]);
        await expect(contactService.list(ownerId, { first: 10, page: 99, search: "Example", sort: "RECENT" }))
            .resolves.toMatchObject({ items: [{ id }], totalCount: 21, pageInfo: { page: 3, hasNextPage: false } });
        expect(contact.count).toHaveBeenCalledWith({ where: { ownerId, AND: expect.arrayContaining([{ OR: expect.arrayContaining([
            { company: { contains: "Example", mode: "insensitive" } },
        ]) }]) } });
        expect(contact.findMany).toHaveBeenCalledWith({
            ...contact.count.mock.calls[0][0], skip: 20, take: 10, orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        });
    });
});
