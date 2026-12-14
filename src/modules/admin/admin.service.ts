import { AppError } from "../../common/errors/app.error.js";
import { userService } from "../users/user.service.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { authorizeAdmin, canReadAdminAudit, visibleUserRole } from "./admin.authorization.js";
import { adminRepository } from "./admin.repository.js";
import { adminIdentityView, adminSessionView, adminUserView } from "./admin.serializer.js";
import { adminActivityInput, adminSessionsInput, adminUserId, adminUsersInput, type AdminPageInput } from "./admin.validation.js";

const notFound = () => new AppError("User not found", 404, "NOT_FOUND");

const pageResult = <T>(items: T[], total: number, input: AdminPageInput) => ({
    items, total, page: input.page, pageSize: input.pageSize,
    hasNextPage: input.page < 500 && input.page * input.pageSize < total,
});

export const adminService = {
    profile(user: AuthenticatedUser | null) {
        return userService.getMyProfile(authorizeAdmin(user, "workspace").id);
    },
    updateProfile(user: AuthenticatedUser | null, input: unknown) {
        return userService.updateMyProfile(authorizeAdmin(user, "workspace").id, input);
    },
    access(user: AuthenticatedUser | null) {
        const actor = authorizeAdmin(user, "workspace");
        return { userId: actor.id, role: actor.role, canReadAudit: canReadAdminAudit(actor) };
    },
    async users(user: AuthenticatedUser | null, raw: unknown) {
        const actor = authorizeAdmin(user, "users");
        const input = adminUsersInput.parse(raw);
        const [rows, total] = await adminRepository.users(input, visibleUserRole(actor), new Date());
        await adminRepository.audit(actor.id, "ADMIN_USERS_VIEWED");
        return pageResult(rows.map(adminUserView), total, input);
    },
    async user(user: AuthenticatedUser | null, target: unknown) {
        const actor = authorizeAdmin(user, "users");
        const id = adminUserId.parse(target);
        const row = await adminRepository.user(id, visibleUserRole(actor), new Date());
        if (!row) throw notFound();
        await adminRepository.audit(actor.id, "ADMIN_USER_VIEWED", id);
        return adminUserView(row);
    },
    async sessions(user: AuthenticatedUser | null, raw: unknown, target?: unknown) {
        const actor = authorizeAdmin(user, "sessions");
        const input = adminSessionsInput.parse(raw);
        const id = target === undefined ? undefined : adminUserId.parse(target);
        const role = visibleUserRole(actor);
        if (id && !await adminRepository.visibleUser(id, role)) throw notFound();
        const now = new Date();
        const [rows, total] = await adminRepository.sessions(input, role, now, id);
        await adminRepository.audit(actor.id, "ADMIN_SESSIONS_VIEWED", id);
        return pageResult(rows.map((row) => adminSessionView(row, now)), total, input);
    },
    async identities(user: AuthenticatedUser | null, target: unknown, raw: unknown) {
        const actor = authorizeAdmin(user, "identities");
        const id = adminUserId.parse(target);
        const input = adminActivityInput.parse(raw);
        const role = visibleUserRole(actor);
        if (!await adminRepository.visibleUser(id, role)) throw notFound();
        const [rows, total] = await adminRepository.identities(id, role, input);
        await adminRepository.audit(actor.id, "ADMIN_IDENTITIES_VIEWED", id);
        return pageResult(rows.map(adminIdentityView), total, input);
    },
    async activity(user: AuthenticatedUser | null, raw: unknown, target?: unknown) {
        const actor = authorizeAdmin(user, "audit");
        const input = adminActivityInput.parse(raw);
        const id = target === undefined ? undefined : adminUserId.parse(target);
        if (id && !await adminRepository.visibleUser(id, undefined)) throw notFound();
        const [rows, total] = await adminRepository.activity(input, id);
        await adminRepository.audit(actor.id, "ADMIN_ACTIVITY_VIEWED", id);
        return pageResult(rows.map((row) => ({
            id: row.id, action: row.eventType, actorId: row.actorUserId, targetUserId: row.entityId,
            createdAt: row.createdAt.toISOString(),
        })), total, input);
    },
};
