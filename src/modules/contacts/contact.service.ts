import { z } from "zod";
import { AppError } from "../../common/errors/app.error.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { readNumberedPage } from "../../infrastructure/database/numbered-page.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { recordAudit } from "../activity/audit-events.js";

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional()
    .transform((value) => value === "" ? null : value);

const contactInput = z.strictObject({
    firstName: z.string().trim().min(1).max(100),
    lastName: optionalText(100),
    email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
    phone: optionalText(50),
    company: optionalText(200),
    jobTitle: optionalText(200),
    notes: optionalText(4000),
});
const updateInput = contactInput.partial().refine(
    (input) => Object.values(input).some((value) => value !== undefined),
    "Provide at least one contact field"
);
const listInput = z.strictObject({
    first: z.coerce.number().int().min(1).max(50).default(20),
    after: z.string().max(1024).optional(),
    page: z.coerce.number().int().min(1).max(2147483647).optional(),
    search: z.string().trim().max(100).optional(),
    sort: z.enum(["NAME", "RECENT"]).default("NAME"),
}).refine(({ page, after }) => page === undefined || !after, "Use either page or after");
const cursorSchema = z.object({
    id: z.uuid(), key: z.string(), sort: z.enum(["NAME", "RECENT"]), search: z.string(),
});
const notFound = () => new AppError("Contact not found", 404, "NOT_FOUND");
const view = ({ ownerId: _ownerId, createdAt, updatedAt, ...contact }: Awaited<ReturnType<typeof prisma.contact.create>>) => ({
    ...contact, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(),
});

const handleWriteError = (error: unknown): never => {
    const code = (error as { code?: string } | null)?.code;
    if (code === "P2002") throw new AppError("A contact with this email already exists", 409, "CONFLICT");
    if (code === "P2025") throw notFound();
    throw error;
};

export const contactService = {
    async list(ownerId: string, input: unknown) {
        const { first, after, page, search = "", sort } = listInput.parse(input);
        const column = sort === "NAME" ? "firstName" : "updatedAt";
        const direction = sort === "NAME" ? "asc" : "desc";
        const comparison = sort === "NAME" ? "gt" : "lt";
        const filters: Prisma.ContactWhereInput[] = search.split(/\s+/).filter(Boolean).map((term) => ({
            OR: (["firstName", "lastName", "email", "company"] as const).map((field) => ({
                [field]: { contains: term.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" },
            })),
        }));
        if (after) {
            try {
                const cursor = cursorSchema.parse(JSON.parse(Buffer.from(after, "base64url").toString()));
                if (cursor.sort !== sort || cursor.search !== search) throw new Error();
                const key = sort === "NAME" ? cursor.key : new Date(z.iso.datetime().parse(cursor.key));
                filters.push({ OR: [
                    { [column]: { [comparison]: key } },
                    { [column]: key, id: { [comparison]: cursor.id } },
                ] });
            } catch {
                throw new AppError("Invalid contact cursor", 400, "BAD_USER_INPUT");
            }
        }
        const where = { ownerId, AND: filters };
        const orderBy: Prisma.ContactOrderByWithRelationInput[] = [{ [column]: direction }, { id: direction }];
        if (page !== undefined) {
            const { records, ...pagination } = await readNumberedPage(first, page,
                tx => tx.contact.count({ where }),
                (tx, skip) => tx.contact.findMany({ where, orderBy, skip, take: first }),
            );
            return { items: records.map(view), ...pagination };
        }
        const records = await prisma.contact.findMany({ where, orderBy, take: first + 1 });
        const items = records.slice(0, first).map(view);
        const last = items.at(-1);
        const hasNextPage = records.length > first;
        return { items, pageInfo: { hasNextPage, endCursor: hasNextPage && last
            ? Buffer.from(JSON.stringify({ id: last.id, key: last[column], sort, search })).toString("base64url")
            : null } };
    },

    async get(ownerId: string, id: unknown) {
        const record = await prisma.contact.findFirst({ where: { ownerId, id: z.uuid().parse(id) } });
        if (!record) throw notFound();
        return view(record);
    },

    async create(ownerId: string, input: unknown) {
        const data = contactInput.parse(input);
        try {
            return await prisma.$transaction(async (tx) => {
                const contact = await tx.contact.create({ data: { ...data, ownerId } });
                await recordAudit(tx, "CONTACT_CREATED", { userId: ownerId, role: "USER", entityType: "Contact", entityId: contact.id });
                return view(contact);
            });
        } catch (error) {
            return handleWriteError(error);
        }
    },

    async update(ownerId: string, id: unknown, input: unknown) {
        const data = updateInput.parse(input);
        try {
            const contactId = z.uuid().parse(id);
            return await prisma.$transaction(async (tx) => {
                const contact = await tx.contact.update({ where: { id: contactId, ownerId }, data });
                await recordAudit(tx, "CONTACT_UPDATED", { userId: ownerId, role: "USER", entityType: "Contact", entityId: contactId });
                return view(contact);
            });
        } catch (error) {
            return handleWriteError(error);
        }
    },

    async remove(ownerId: string, id: unknown) {
        const contactId = z.uuid().parse(id);
        return prisma.$transaction(async (tx) => {
            const result = await tx.contact.deleteMany({ where: { ownerId, id: contactId } });
            if (result.count !== 1) throw notFound();
            await recordAudit(tx, "CONTACT_DELETED", { userId: ownerId, role: "USER", entityType: "Contact", entityId: contactId });
            return true;
        });
    },
};
