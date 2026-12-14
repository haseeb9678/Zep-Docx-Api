import type { Prisma } from "../../generated/prisma/client.js";
import type { AuthProvider, UserRole } from "../../generated/prisma/enums.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { logger } from "../../config/logger.js";

export const auditCatalog = {
    AUTH_REGISTERED: ["AUTHENTICATION", "Account registered"],
    AUTH_LOGIN_SUCCEEDED: ["AUTHENTICATION", "Signed in"],
    AUTH_LOGIN_FAILED: ["AUTHENTICATION", "Sign-in failed", "FAILURE"],
    AUTH_OAUTH_SUCCEEDED: ["AUTHENTICATION", "Signed in with OAuth"],
    AUTH_OAUTH_FAILED: ["AUTHENTICATION", "OAuth sign-in failed", "FAILURE"],
    AUTH_LOGOUT: ["SESSION", "Signed out"],
    AUTH_SESSION_CREATED: ["SESSION", "Session created"],
    AUTH_SESSION_REVOKED: ["SESSION", "Session revoked"],
    AUTH_SESSIONS_REVOKED: ["SESSION", "Sessions revoked"],
    AUTH_REFRESH_REPLAY: ["SECURITY", "Refresh token reuse detected", "FAILURE"],
    AUTH_PASSWORD_RESET_REQUESTED: ["SECURITY", "Password reset requested"],
    AUTH_PASSWORD_RESET: ["SECURITY", "Password reset"],
    AUTH_PASSWORD_CHANGED: ["SECURITY", "Password changed"],
    AUTH_EMAIL_VERIFIED: ["SECURITY", "Email verified"],
    AUTH_IDENTITY_LINKED: ["IDENTITY", "Sign-in method linked"],
    AUTH_IDENTITY_UNLINKED: ["IDENTITY", "Sign-in method removed"],
    ENVELOPE_CREATED: ["ENVELOPE", "Envelope created"],
    ENVELOPE_UPDATED: ["ENVELOPE", "Envelope updated"],
    ENVELOPE_DELETED: ["ENVELOPE", "Envelope deleted"],
    ENVELOPE_SENT: ["ENVELOPE", "Envelope sent for signing"],
    ENVELOPE_REISSUED: ["ENVELOPE", "Envelope reissued"],
    ENVELOPE_VOIDED: ["ENVELOPE", "Envelope voided"],
    ENVELOPE_EXPIRED: ["ENVELOPE", "Envelope expired"],
    DOCUMENT_ADDED: ["DOCUMENT", "Document added"],
    DOCUMENT_UPDATED: ["DOCUMENT", "Document updated"],
    DOCUMENT_REPLACED: ["DOCUMENT", "Document replaced"],
    DOCUMENT_REMOVED: ["DOCUMENT", "Document removed"],
    FILE_UPLOAD_CONFIRMED: ["DOCUMENT", "Upload confirmed"],
    FILE_DOWNLOAD_AUTHORIZED: ["DOCUMENT", "Download authorized"],
    RECIPIENT_ADDED: ["SIGNING", "Recipient added"],
    RECIPIENT_UPDATED: ["SIGNING", "Recipient updated"],
    RECIPIENT_REMOVED: ["SIGNING", "Recipient removed"],
    SIGNING_INVITATION_RESENT: ["SIGNING", "Invitation resent"],
    SIGNING_INVITATION_EXCHANGED: ["SIGNING", "Recipient opened a signing session"],
    SIGNING_DOCUMENT_ACCESS_AUTHORIZED: ["SIGNING", "Signing document access authorized"],
    ELECTRONIC_CONSENT_ACCEPTED: ["SIGNING", "Electronic consent given"],
    RECIPIENT_SIGNED: ["SIGNING", "Recipient signed"],
    RECIPIENT_APPROVED: ["SIGNING", "Recipient approved"],
    RECIPIENT_DECLINED: ["SIGNING", "Recipient declined"],
    TEMPLATE_CREATED: ["TEMPLATE", "Template created"],
    TEMPLATE_UPDATED: ["TEMPLATE", "Template updated"],
    TEMPLATE_DELETED: ["TEMPLATE", "Template deleted"],
    TEMPLATE_DUPLICATED: ["TEMPLATE", "Template duplicated"],
    ENVELOPE_SAVED_AS_TEMPLATE: ["TEMPLATE", "Envelope saved as template"],
    ENVELOPE_CREATED_FROM_TEMPLATE: ["TEMPLATE", "Template used"],
    CONTACT_CREATED: ["CONTACT", "Contact created"],
    CONTACT_UPDATED: ["CONTACT", "Contact updated"],
    CONTACT_DELETED: ["CONTACT", "Contact deleted"],
    SIGNED_DOCUMENT_PUBLISHED: ["FINALIZATION", "Signed document published"],
    PDF_GENERATION_RETRIED: ["FINALIZATION", "PDF generation retried"],
    PDF_GENERATION_FAILED: ["FINALIZATION", "PDF generation failed", "FAILURE"],
    SIGNING_INVITATION_ACCEPTED: ["EMAIL", "Invitation email accepted by provider"],
    SIGNING_INVITATION_FAILED: ["EMAIL", "Invitation email failed", "FAILURE"],
    RECIPIENT_ACTION_EMAIL_ACCEPTED: ["EMAIL", "Recipient update accepted by provider"],
    RECIPIENT_ACTION_EMAIL_FAILED: ["EMAIL", "Recipient update email failed", "FAILURE"],
    COMPLETION_EMAIL_ACCEPTED: ["EMAIL", "Completion email accepted by provider"],
    COMPLETION_EMAIL_FAILED: ["EMAIL", "Completion email failed", "FAILURE"],
    ADMIN_USERS_VIEWED: ["ADMINISTRATION", "User directory viewed"],
    ADMIN_USER_VIEWED: ["ADMINISTRATION", "User details viewed"],
    ADMIN_SESSIONS_VIEWED: ["ADMINISTRATION", "Sessions viewed"],
    ADMIN_IDENTITIES_VIEWED: ["ADMINISTRATION", "Sign-in methods viewed"],
    ADMIN_ACTIVITY_VIEWED: ["ADMINISTRATION", "Legacy admin activity viewed"],
    ADMIN_AUDIT_VIEWED: ["ADMINISTRATION", "Audit history viewed"],
    ADMIN_AUDIT_SUMMARY_VIEWED: ["ADMINISTRATION", "Audit summary viewed"],
} as const;

export type AuditEventType = keyof typeof auditCatalog;
type RecordedEvent = Extract<AuditEventType, `AUTH_${string}` | `CONTACT_${string}` | `ADMIN_AUDIT_${string}` | "PDF_GENERATION_FAILED">;

export function auditPlatform(userAgent = "") {
    if (/Android/i.test(userAgent)) return "Android";
    if (/iPhone|iPad/i.test(userAgent)) return "iOS";
    if (/Windows/i.test(userAgent)) return "Windows";
    if (/Macintosh/i.test(userAgent)) return "macOS";
    if (/Linux/i.test(userAgent)) return "Linux";
    return undefined;
}

type AuditWriter = { auditEvent: { create: (args: {
    data: Prisma.AuditEventUncheckedCreateInput; select: { id: true };
}) => PromiseLike<{ id: string }> };
    user: { findUnique: (args: { where: { id: string }; select: { role: true } }) => PromiseLike<{ role: UserRole } | null> };
};

export async function recordAudit(tx: AuditWriter, eventType: RecordedEvent, input: {
    userId?: string;
    role?: UserRole;
    entityType?: "User" | "AuthSession" | "AuthIdentity" | "Contact" | "AdminUserDirectory" | "PdfGenerationJob";
    entityId?: string;
    envelopeRevisionId?: string;
    provider?: AuthProvider;
    userAgent?: string;
    requestId?: string;
}) {
    const platform = auditPlatform(input.userAgent);
    const role = input.role ?? (input.userId
        ? (await tx.user.findUnique({ where: { id: input.userId }, select: { role: true } }))?.role
        : undefined);
    return tx.auditEvent.create({
        data: {
            eventType, actorType: input.userId ? "USER" : "SYSTEM", actorUserId: input.userId,
            entityType: input.entityType, entityId: input.entityId,
            envelopeRevisionId: input.envelopeRevisionId,
            requestId: input.requestId?.slice(0, 128),
            metadata: { ...(input.provider && { provider: input.provider }), ...(role && { actorRole: role }),
                ...(platform && { platform }) },
        },
        select: { id: true },
    });
}

// Anonymous traffic and identified attempts have independent per-process write budgets.
let failureWindow = 0;
const failures = { known: 0, anonymous: 0 };
export async function recordAuthenticationFailure(
    eventType: "AUTH_LOGIN_FAILED" | "AUTH_OAUTH_FAILED",
    input: { userId?: string; role?: UserRole; provider: AuthProvider; userAgent?: string; requestId?: string },
) {
    const minute = Math.floor(Date.now() / 60_000);
    if (failureWindow !== minute) {
        failureWindow = minute;
        failures.known = 0;
        failures.anonymous = 0;
    }
    const bucket = input.userId ? "known" : "anonymous";
    if (failures[bucket] >= (input.userId ? 120 : 30)) return;
    failures[bucket]++;
    try {
        await recordAudit(prisma, eventType, input);
    } catch {
        logger.warn("Authentication failure audit could not be stored");
    }
}
