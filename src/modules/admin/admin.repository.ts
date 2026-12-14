import type { Prisma } from "../../generated/prisma/client.js";
import type { UserRole } from "../../generated/prisma/enums.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import type { AdminPageInput, AdminSessionsInput, AdminUsersInput } from "./admin.validation.js";

const person = { id: true, firstName: true, lastName: true, email: true } as const;
const userSummary = {
    ...person, avatarUrl: true, role: true, status: true, emailVerifiedAt: true, lastLoginAt: true,
    createdAt: true, updatedAt: true,
    authIdentities: { select: { provider: true }, distinct: ["provider"] },
} satisfies Prisma.UserSelect;
const identitySummary = { id: true, provider: true, created_at: true, updated_at: true } as const;
const sessionSummary = {
    id: true, created_at: true, expires_at: true, absolute_expires_at: true, revoked_at: true,
    user_agent: true, ip_address: true, user: { select: person },
} as const;

export const adminReadEvents = [
    "ADMIN_USERS_VIEWED", "ADMIN_USER_VIEWED", "ADMIN_SESSIONS_VIEWED",
    "ADMIN_IDENTITIES_VIEWED", "ADMIN_ACTIVITY_VIEWED",
] as const;
export type AdminReadEvent = typeof adminReadEvents[number];

const activeSession = (now: Date) => ({
    revoked_at: null, expires_at: { gt: now }, absolute_expires_at: { gt: now },
} satisfies Prisma.AuthSessionWhereInput);

const publicUserSelect = (now: Date) => ({
    ...userSummary,
    _count: { select: { sessions: { where: activeSession(now) } } },
} satisfies Prisma.UserSelect);

export type AdminUserRecord = Prisma.UserGetPayload<{ select: ReturnType<typeof publicUserSelect> }>;
export type AdminSessionRecord = Prisma.AuthSessionGetPayload<{ select: typeof sessionSummary }>;
export type AdminIdentityRecord = Prisma.AuthIdentityGetPayload<{ select: typeof identitySummary }>;

const orders = {
    NEWEST: [{ createdAt: "desc" }, { id: "desc" }],
    OLDEST: [{ createdAt: "asc" }, { id: "asc" }],
    NAME: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
    LAST_LOGIN: [{ lastLoginAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
} satisfies Record<AdminUsersInput["sort"], Prisma.UserOrderByWithRelationInput[]>;

function userSearch(search?: string): Prisma.UserWhereInput {
    const terms = search?.split(/\s+/).filter(Boolean);
    if (!terms?.length) return {};
    return { AND: terms.map((term) => ({
        OR: (["firstName", "lastName", "email"] as const).map((field) => ({
            [field]: { contains: term.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" },
        })),
    })) };
}

const offset = ({ page, pageSize }: AdminPageInput) => ({ skip: (page - 1) * pageSize, take: pageSize });
const nextUtcDay = (day: string) => new Date(Date.parse(day) + 86_400_000);

export const adminRepository = {
    users(input: AdminUsersInput, permittedRole: UserRole | undefined, now: Date) {
        const where: Prisma.UserWhereInput = {
            AND: [{ role: permittedRole }, { role: input.role }, userSearch(input.search)],
            status: input.status,
            ...(input.verification && { emailVerifiedAt: input.verification === "VERIFIED" ? { not: null } : null }),
            ...(input.createdFrom || input.createdThrough ? { createdAt: {
                ...(input.createdFrom && { gte: new Date(input.createdFrom) }),
                ...(input.createdThrough && { lt: nextUtcDay(input.createdThrough) }),
            } } : {}),
        };
        return prisma.$transaction([
            prisma.user.findMany({ where, select: publicUserSelect(now), orderBy: orders[input.sort], ...offset(input) }),
            prisma.user.count({ where }),
        ], { isolationLevel: "RepeatableRead" });
    },
    user(id: string, role: UserRole | undefined, now: Date) {
        return prisma.user.findFirst({ where: { id, role }, select: publicUserSelect(now) });
    },
    visibleUser(id: string, role: UserRole | undefined) {
        return prisma.user.findFirst({ where: { id, role }, select: { id: true } });
    },
    sessions(input: AdminSessionsInput, role: UserRole | undefined, now: Date, userId?: string) {
        const state: Prisma.AuthSessionWhereInput = input.status === "ACTIVE" ? activeSession(now)
            : input.status === "REVOKED" ? { revoked_at: { not: null } }
            : input.status === "EXPIRED" ? { revoked_at: null, OR: [
                { expires_at: { lte: now } }, { absolute_expires_at: { lte: now } },
            ] } : {};
        const where = { ...state, userId, user: { role, ...userSearch(input.search) } };
        return prisma.$transaction([
            prisma.authSession.findMany({
                where, select: sessionSummary, orderBy: [{ created_at: "desc" }, { id: "desc" }], ...offset(input),
            }),
            prisma.authSession.count({ where }),
        ], { isolationLevel: "RepeatableRead" });
    },
    identities(userId: string, role: UserRole | undefined, input: AdminPageInput) {
        const where = { userId, user: { role } };
        return prisma.$transaction([
            prisma.authIdentity.findMany({
                where, select: identitySummary, orderBy: [{ created_at: "desc" }, { id: "desc" }], ...offset(input),
            }),
            prisma.authIdentity.count({ where }),
        ], { isolationLevel: "RepeatableRead" });
    },
    activity(input: AdminPageInput, targetUserId?: string) {
        const where = {
            eventType: { in: [...adminReadEvents] }, actorType: "USER" as const, entityType: "AdminUserDirectory",
            entityId: targetUserId,
        };
        return prisma.$transaction([
            prisma.auditEvent.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], ...offset(input),
                select: { id: true, eventType: true, createdAt: true, entityId: true, actorUserId: true },
            }),
            prisma.auditEvent.count({ where }),
        ], { isolationLevel: "RepeatableRead" });
    },
    async audit(actorUserId: string, eventType: AdminReadEvent, entityId?: string) {
        await prisma.auditEvent.create({
            data: { actorType: "USER", actorUserId, eventType, entityType: "AdminUserDirectory", entityId }, select: { id: true },
        });
    },
};
