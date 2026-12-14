import { isIP } from "node:net";
import type { AdminIdentityRecord, AdminSessionRecord, AdminUserRecord } from "./admin.repository.js";

export function adminUserView(user: AdminUserRecord) {
    return {
        id: user.id, firstName: user.firstName, lastName: user.lastName, email: user.email,
        avatarUrl: user.avatarUrl, role: user.role, status: user.status,
        providers: [...new Set(user.authIdentities.map(({ provider }) => provider))].sort(),
        activeSessionCount: user._count.sessions,
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
        lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
        emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    };
}

export function maskSessionIp(address: string | null): string | null {
    if (!address) return null;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    const ip = mapped?.[1] ?? address;
    if (isIP(ip) === 4) return ip.split(".").slice(0, 3).join(".") + ".x";
    if (isIP(ip) !== 6 || ip.includes("%")) return null;
    const normalized = new URL("http://[" + ip + "]").hostname.slice(1, -1);
    const leading = normalized.split("::")[0].split(":").filter(Boolean);
    return [leading[0] ?? "0", leading[1] ?? "0"].join(":") + ":…";
}

const browserRules = [
    [/Edg(?:A|iOS)?\//i, "Edge"], [/OPR\//i, "Opera"], [/Firefox\/|FxiOS\//i, "Firefox"],
    [/Chrome\/|CriOS\//i, "Chrome"], [/Safari\//i, "Safari"],
] as const;
const osRules = [
    [/Android/i, "Android"], [/iPhone|iPad|iPod/i, "iOS"], [/Windows/i, "Windows"],
    [/Macintosh|Mac OS X/i, "macOS"], [/Linux/i, "Linux"],
] as const;

export function adminSessionView(session: AdminSessionRecord, now: Date) {
    const expiresAt = new Date(Math.min(session.expires_at.getTime(), session.absolute_expires_at.getTime()));
    const userAgent = session.user_agent ?? "";
    const status = session.revoked_at ? "REVOKED" : expiresAt <= now ? "EXPIRED" : "ACTIVE";
    return {
        id: session.id,
        user: {
            id: session.user.id, email: session.user.email, firstName: session.user.firstName, lastName: session.user.lastName,
        },
        browser: browserRules.find(([rule]) => rule.test(userAgent))?.[1] ?? null,
        operatingSystem: osRules.find(([rule]) => rule.test(userAgent))?.[1] ?? null,
        maskedIp: maskSessionIp(session.ip_address),
        createdAt: session.created_at.toISOString(),
        expiresAt: expiresAt.toISOString(),
        revokedAt: session.revoked_at?.toISOString() ?? null,
        status,
    };
}

export function adminIdentityView(identity: AdminIdentityRecord) {
    return {
        id: identity.id,
        provider: identity.provider,
        linkedAt: identity.created_at.toISOString(),
        updatedAt: identity.updated_at.toISOString(),
    };
}
