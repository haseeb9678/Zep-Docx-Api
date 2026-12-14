import { createHash } from "node:crypto";
import { z } from "zod";
import { AppError } from "../../common/errors/app.error.js";
import type { Prisma } from "../../generated/prisma/client.js";
import type { AuthenticatedUser } from "../../graphql/context.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { auditCatalog, recordAudit, type AuditEventType } from "../activity/audit-events.js";
import { authorizeAdmin, visibleUserRole } from "./admin.authorization.js";
import { adminRepository } from "./admin.repository.js";
import { adminUserId } from "./admin.validation.js";

const day = 86_400_000;
const eventTypes = Object.keys(auditCatalog) as AuditEventType[];
const providers = z.enum(["LOCAL", "GOOGLE", "GITHUB", "MICROSOFT", "COGNITO"]);
const windowInput = z.strictObject({
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
});
const filtersInput = windowInput.extend({
    first: z.coerce.number().int().min(1).max(50).default(25),
    after: z.string().max(512).optional(),
    category: z.enum(["AUTHENTICATION", "SECURITY", "IDENTITY", "SESSION", "ENVELOPE", "DOCUMENT", "SIGNING",
        "TEMPLATE", "CONTACT", "FINALIZATION", "EMAIL", "ADMINISTRATION"]).optional(),
    eventType: z.enum(eventTypes).optional(),
    outcome: z.enum(["SUCCESS", "FAILURE"]).optional(),
    relationship: z.enum(["ACTOR", "TARGET"]).optional(),
});
const cursorInput = z.object({ at: z.iso.datetime(), id: z.uuid(), scope: z.string(), to: z.iso.datetime() });
const invalid = (message: string) => new AppError(message, 400, "BAD_USER_INPUT");

function auditWindow(input: z.infer<typeof windowInput>, anchor = new Date()) {
    const to = input.to ? new Date(input.to) : anchor;
    const from = input.from ? new Date(input.from) : new Date(to.getTime() - 30 * day);
    if (from >= to || to.getTime() - from.getTime() > 90 * day) throw invalid("Select a date range of up to 90 days");
    return { gte: from, lt: to };
}

async function userScope(actor: AuthenticatedUser, rawUserId: unknown, relationship?: "ACTOR" | "TARGET") {
    const role = visibleUserRole(actor);
    const userId = rawUserId === undefined ? undefined : adminUserId.parse(rawUserId);
    if (relationship && !userId) throw invalid("Select a user to filter by relationship");
    if (userId && !await adminRepository.visibleUser(userId, role)) throw new AppError("User not found", 404, "NOT_FOUND");

    const conditions: Prisma.AuditEventWhereInput[] = [];
    if (role) {
        conditions.push(
            { NOT: { eventType: { startsWith: "ADMIN_" } } },
            { OR: [
                { actorUser: { role } },
                { actorUserId: null, actorType: "RECIPIENT", actorRecipient: { user: { role } } },
                { actorUserId: null, actorType: "RECIPIENT", actorRecipient: { userId: null }, envelope: { creator: { role } } },
                { actorUserId: null, actorType: "SYSTEM", envelope: { creator: { role } } },
                { actorUserId: null, actorType: "SYSTEM", revision: { envelope: { creator: { role } } } },
            ] },
            { OR: [{ envelopeId: null }, { envelope: { creator: { role } } }] },
            { OR: [{ envelopeRevisionId: null }, { revision: { envelope: { creator: { role } } } }] },
            { OR: [{ templateId: null }, { template: { creator: { role } } }] },
            { OR: [
                { metadata: { path: ["actorRole"], equals: "USER" } },
                { NOT: { OR: [{ eventType: { startsWith: "AUTH_" } }, { eventType: { startsWith: "CONTACT_" } }] } },
            ] },
        );
    }
    if (userId) {
        const byActor = { OR: [{ actorUserId: userId }, { actorRecipient: { userId } }] };
        const byTarget = { OR: [
            { entityType: "AdminUserDirectory", entityId: userId },
            { envelope: { creatorId: userId } },
            { envelopeId: null, revision: { envelope: { creatorId: userId } } },
            { template: { creatorId: userId } },
        ] };
        conditions.push(relationship === "ACTOR" ? byActor : relationship === "TARGET" ? byTarget : { OR: [byActor, byTarget] });
    }
    return { userId, conditions };
}

const eventOutcome = (type: AuditEventType) => auditCatalog[type][2] ?? "SUCCESS";
const selection = {
    id: true, createdAt: true, eventType: true, actorType: true, actorUserId: true, actorRecipientId: true,
    envelopeId: true, envelopeRevisionId: true, templateId: true, entityType: true, entityId: true, metadata: true,
    actorRecipient: { select: { userId: true } }, envelope: { select: { creatorId: true } },
    revision: { select: { envelopeId: true, envelope: { select: { creatorId: true } } } },
    template: { select: { creatorId: true } },
} satisfies Prisma.AuditEventSelect;
const safeEntities = new Set(["User", "AuthSession", "AuthIdentity", "Contact", "Envelope", "Document", "Recipient",
    "Template", "EnvelopeRevision", "AdminUserDirectory", "PdfGenerationJob"]);

function view(row: Prisma.AuditEventGetPayload<{ select: typeof selection }>) {
    const eventType = row.eventType as AuditEventType;
    const [category, title] = auditCatalog[eventType];
    const metadata = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? row.metadata : {};
    const provider = providers.safeParse(metadata.provider);
    const platform = z.enum(["Android", "iOS", "Windows", "macOS", "Linux"]).safeParse(metadata.platform).data ?? null;
    const entityType = row.entityType && safeEntities.has(row.entityType) ? row.entityType : null;
    return {
        id: row.id, category, eventType, title, outcome: eventOutcome(eventType), createdAt: row.createdAt.toISOString(),
        actorType: row.actorType, actorUserId: row.actorUserId ?? row.actorRecipient?.userId ?? null,
        actorRecipientId: row.actorRecipientId, targetUserId: entityType === "AdminUserDirectory" ? row.entityId
            : row.envelope?.creatorId ?? row.revision?.envelope.creatorId ?? row.template?.creatorId ?? null,
        entityType, entityId: entityType ? row.entityId : null, envelopeId: row.envelopeId ?? row.revision?.envelopeId ?? null,
        envelopeRevisionId: row.envelopeRevisionId, templateId: row.templateId, provider: provider.data ?? null, platform,
    };
}

export const adminAuditService = {
    async list(user: AuthenticatedUser | null, raw: unknown, target?: unknown) {
        const actor = authorizeAdmin(user, "workspace");
        const { after, first, ...input } = filtersInput.parse(raw);
        const { userId, conditions } = await userScope(actor, target, input.relationship);
        const scope = createHash("sha256").update(JSON.stringify([actor.id, actor.role, userId, input])).digest("base64url");
        let cursor: z.infer<typeof cursorInput> | undefined;
        if (after) {
            try {
                cursor = cursorInput.parse(JSON.parse(Buffer.from(after, "base64url").toString("utf8")));
                if (cursor.scope !== scope) throw invalid("Invalid activity cursor");
            } catch {
                throw invalid("Invalid activity cursor");
            }
        }
        const createdAt = auditWindow(input, cursor ? new Date(cursor.to) : undefined);
        const types = eventTypes.filter((type) => (!input.eventType || type === input.eventType)
            && (!input.category || auditCatalog[type][0] === input.category)
            && (!input.outcome || eventOutcome(type) === input.outcome));
        if (cursor) {
            const at = new Date(cursor.at);
            conditions.push({ OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: cursor.id } }] });
        }
        const rows = await prisma.auditEvent.findMany({
            where: { eventType: { in: types }, createdAt, AND: conditions },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: first + 1, select: selection,
        });
        const items = rows.slice(0, first).map(view);
        const last = items.at(-1);
        const hasNextPage = rows.length > first;
        await recordAudit(prisma, "ADMIN_AUDIT_VIEWED", {
            userId: actor.id, role: actor.role, entityType: "AdminUserDirectory", entityId: userId,
        });
        return { items, pageInfo: { hasNextPage, endCursor: hasNextPage && last
            ? Buffer.from(JSON.stringify({ at: last.createdAt, id: last.id, scope, to: createdAt.lt.toISOString() })).toString("base64url") : null } };
    },

    async summary(user: AuthenticatedUser | null, target: unknown, raw: unknown) {
        const actor = authorizeAdmin(user, "workspace");
        const targetId = adminUserId.parse(target);
        const { conditions } = await userScope(actor, targetId);
        const createdAt = auditWindow(windowInput.parse(raw));
        const rows = await prisma.auditEvent.groupBy({
            by: ["eventType"], where: { eventType: { in: eventTypes }, createdAt, AND: conditions }, _count: { _all: true },
        });
        await recordAudit(prisma, "ADMIN_AUDIT_SUMMARY_VIEWED", {
            userId: actor.id, role: actor.role, entityType: "AdminUserDirectory", entityId: targetId,
        });
        const counts = new Map(rows.map((row) => [row.eventType, row._count._all]));
        const count = (types: string[]) => types.reduce((sum, type) => sum + (counts.get(type) ?? 0), 0);
        const category = (...categories: string[]) => count(eventTypes.filter((type) => categories.includes(auditCatalog[type][0])));
        return {
            total: count(eventTypes), successfulLogins: count(["AUTH_LOGIN_SUCCEEDED", "AUTH_OAUTH_SUCCEEDED"]),
            failedLogins: count(["AUTH_LOGIN_FAILED", "AUTH_OAUTH_FAILED"]), security: category("SECURITY"),
            identities: category("IDENTITY"), sessions: category("SESSION"), envelopes: category("ENVELOPE", "DOCUMENT", "SIGNING", "FINALIZATION"),
        };
    },
};
