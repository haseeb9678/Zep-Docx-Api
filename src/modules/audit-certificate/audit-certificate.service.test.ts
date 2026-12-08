import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { renderAuditCertificate } from "./audit-certificate.service.js";

describe("audit certificate rendering", () => {
    it("embeds local fonts and paginates long Unicode recipient and audit histories", async () => {
        const recipients = Array.from({ length: 22 }, (_, index) => ({
            name: `Recipient ${index + 1} with a deliberately long display name · 张伟`,
            email: `recipient-${index + 1}-with-a-long-address@example.test`,
            role: index % 2 ? "SIGNER" : "APPROVER",
            signingOrder: index,
            status: "COMPLETED",
            viewedAt: "2026-11-02T09:00:00.000Z",
            completedAt: "2026-11-02T10:00:00.000Z",
            ipAddress: "203.0.113.42",
            authenticationMethod: "Invitation link (service event recorded)",
            signatureMethods: [index % 2 ? "Drawn signature" : "Typed signature"],
        }));
        const auditTimeline = Array.from({ length: 55 }, (_, index) => ({
            eventType: index % 2 ? "RECIPIENT_SIGNED" : "SIGNING_INVITATION_EXCHANGED",
            createdAt: new Date(Date.UTC(2026, 10, 2, 8, index)).toISOString(),
            actorName: `Recipient ${index + 1} · 张伟`,
            actorType: "RECIPIENT",
            ipAddress: "203.0.113.42",
        }));
        const input = {
            envelopeId: "envelope-1234567890",
            revisionId: "revision-1234567890",
            revisionNumber: 8,
            title: "International Services Agreement — Long document title for pagination testing",
            documentName: "international-services-agreement-with-a-long-filename.pdf",
            sourceChecksum: "a".repeat(64),
            originalChecksum: "a".repeat(64),
            signedPdfChecksum: "b".repeat(64),
            signingMode: "SEQUENTIAL" as const,
            issuedAt: "2026-11-01T10:00:00.000Z",
            completedAt: "2026-11-02T10:00:00.000Z",
            generatedAt: "2026-11-02T10:01:00.000Z",
            certificateId: "certificate-1234567890",
            signedDocumentId: "signed-document-1234567890",
            creatorName: "Ada Example",
            creatorEmail: "ada@example.test",
            createdAt: "2026-10-25T10:00:00.000Z",
            sentAt: "2026-11-01T10:00:00.000Z",
            renderingVersion: 1,
            recipients,
            consents: recipients.map((recipient) => ({
                recipientName: recipient.name,
                policyVersion: "1",
                consentTextHash: "c".repeat(64),
                acceptedAt: "2026-11-02T09:00:00.000Z",
            })),
            auditTimeline,
        };

        const rendered = await renderAuditCertificate(input);
        const document = await PDFDocument.load(rendered.bytes);

        expect(rendered.pageCount).toBeGreaterThan(1);
        expect(document.getPageCount()).toBe(rendered.pageCount);
        expect(rendered.checksumSha256).toBe(createHash("sha256").update(rendered.bytes).digest("hex"));
        expect(rendered.bytes.byteLength).toBeLessThan(5 * 1024 * 1024);
    }, 60_000);
});
