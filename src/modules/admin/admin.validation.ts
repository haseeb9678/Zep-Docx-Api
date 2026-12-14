import { z } from "zod";

const page = {
    page: z.union([z.string().regex(/^\d+$/).transform(Number), z.number()]).pipe(z.number().int().min(1).max(500)).default(1),
    pageSize: z.union([z.string().regex(/^\d+$/).transform(Number), z.number()]).pipe(z.number().int().min(1).max(50)).default(20),
};
const search = z.string().trim().max(100).optional();
const date = z.iso.date();

export const adminUserId = z.uuid();
export const adminUsersInput = z.strictObject({
    ...page,
    search,
    role: z.enum(["USER", "ADMIN", "SUPER_ADMIN"]).optional(),
    status: z.enum(["ACTIVE", "SUSPENDED", "DEACTIVATED"]).optional(),
    verification: z.enum(["VERIFIED", "UNVERIFIED"]).optional(),
    createdFrom: date.optional(),
    createdThrough: date.optional(),
    sort: z.enum(["NEWEST", "OLDEST", "NAME", "LAST_LOGIN"]).default("NEWEST"),
}).refine(({ createdFrom, createdThrough }) => !createdFrom || !createdThrough || createdFrom <= createdThrough, {
    path: ["createdThrough"],
    message: "End date must be on or after the start date",
});

export const adminSessionsInput = z.strictObject({
    ...page,
    search,
    status: z.enum(["ACTIVE", "EXPIRED", "REVOKED"]).optional(),
});
export const adminActivityInput = z.strictObject(page);
export type AdminUsersInput = z.infer<typeof adminUsersInput>;
export type AdminSessionsInput = z.infer<typeof adminSessionsInput>;
export type AdminPageInput = z.infer<typeof adminActivityInput>;
