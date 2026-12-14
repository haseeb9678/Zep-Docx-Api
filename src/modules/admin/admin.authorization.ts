import { requireRole } from "../../common/guards/auth.guard.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import type { UserRole } from "../../generated/prisma/enums.js";

type AdminPermission = "workspace" | "users" | "sessions" | "identities" | "audit";

const permissions = {
    workspace: ["ADMIN", "SUPER_ADMIN"],
    users: ["ADMIN", "SUPER_ADMIN"],
    sessions: ["ADMIN", "SUPER_ADMIN"],
    identities: ["ADMIN", "SUPER_ADMIN"],
    audit: ["SUPER_ADMIN"],
} as const satisfies Record<AdminPermission, readonly UserRole[]>;

export function authorizeAdmin(user: AuthenticatedUser | null, permission: AdminPermission) {
    return requireRole(user, permissions[permission]);
}

export function visibleUserRole(actor: AuthenticatedUser): UserRole | undefined {
    return actor.role === "SUPER_ADMIN" ? undefined : "USER";
}

export function canReadAdminAudit(actor: AuthenticatedUser) {
    return permissions.audit.some((role) => role === actor.role);
}
