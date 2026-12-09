import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "../../generated/prisma/client.js";

const env = vi.hoisted(() => ({
    JOB_PROVIDER: "local",
    EMAIL_DELIVERY_MODE: "ses",
    INVITATION_ENCRYPTION_KEY: "a".repeat(64),
}));
vi.mock("../../config/env.js", () => ({ env }));
vi.mock("../../config/logger.js", () => ({ logger: { info: vi.fn() } }));

import { decryptInvitationPayload } from "../../common/security/invitation-crypto.js";
import { stageAccountEmail } from "./account-email.js";

describe("SES account email staging", () => {
    it.each(["local", "qstash"])("queues account email inside the existing transaction with %s jobs", async (jobProvider) => {
        env.JOB_PROVIDER = jobProvider;
        const create = vi.fn().mockResolvedValue({ id: "fixture-email-job" });
        const tx = { outboxEvent: { create } } as unknown as Prisma.TransactionClient;
        const mail = { kind: "OTP", code: "123456", tokenId: "fixture", expiresInMinutes: 10, purpose: "reset" } as const;
        await expect(stageAccountEmail(tx, "fixture-account", mail)).resolves.toBe("fixture-email-job");
        const { data } = create.mock.calls[0][0];
        expect(data).toMatchObject({
            eventType: "ACCOUNT_EMAIL_REQUESTED", aggregateType: "Account", aggregateId: "fixture-account",
        });
        expect(data.payload).toEqual({ encrypted: expect.stringMatching(/^v1\./) });
        expect(decryptInvitationPayload(data.payload.encrypted)).toEqual(mail);
    });
});
