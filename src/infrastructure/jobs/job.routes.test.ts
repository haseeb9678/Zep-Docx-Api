import { createHash } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { SignJWT } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { corsMiddleware } from "../../common/middleware/cors.middleware.js";
import { QStashAdapter } from "./qstash.adapter.js";
import { createJobRouter } from "./job.routes.js";

const origin = "https://api.example.test";
const path = "/api/internal/jobs/pdf";
const current = "test-current-signing-key";
const next = "test-next-signing-key";
const job = { version: 1, type: "PDF", jobId: "384b37c5-0526-4807-8196-2858557247fa" } as const;
const queue = new QStashAdapter({
    token: "test-transport-token", currentSigningKey: current, nextSigningKey: next,
    publicUrl: origin, timeoutSeconds: 250,
});
const sign = (body: string, key = current, destination = origin + path) =>
    new SignJWT({ body: createHash("sha256").update(body).digest("base64url") })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuer("Upstash").setSubject(destination).setExpirationTime("2m")
        .sign(new TextEncoder().encode(key));

afterEach(() => vi.unstubAllGlobals());

describe("QStash job HTTP adapter", () => {
    it("verifies the original bytes and both signing keys, destination and job shape", async () => {
        const process = vi.fn();
        const app = express();
        app.use(corsMiddleware);
        app.use(createJobRouter(queue.verify.bind(queue), process));
        app.use(express.json());
        const server = createServer(app);
        try {
            await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
            const address = server.address();
            if (!address || typeof address === "string") throw new Error("No test address");
            const post = (body: string, signature?: string) => fetch(`http://127.0.0.1:${address.port}${path}`, {
                method: "POST", headers: { "Content-Type": "application/json", ...(signature && { "Upstash-Signature": signature }) }, body,
            });
            const body = JSON.stringify(job, null, 2);
            const signed = await post(body, await sign(body));
            expect(signed.status).toBe(204);
            expect(signed.headers.get("access-control-allow-origin")).toBeNull();
            expect((await post(body, await sign(body, next))).status).toBe(204);
            expect((await post(body)).status).toBe(401);
            expect((await post(body, "invalid")).status).toBe(401);
            expect((await post(JSON.stringify(job), await sign(body))).status).toBe(401);
            expect((await post(body, await sign(body, current, origin + "/api/internal/jobs/email"))).status).toBe(401);
            expect((await post("not json", await sign("not json"))).status).toBe(400);
            const wrongType = JSON.stringify({ ...job, type: "EMAIL" });
            expect((await post(wrongType, await sign(wrongType))).status).toBe(400);
            expect(process).toHaveBeenCalledTimes(2);
            expect(process).toHaveBeenCalledWith(job);
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    });

    it("publishes only the versioned job ID message through the SDK", async () => {
        const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
            Response.json({ messageId: "mock-delivery" }));
        vi.stubGlobal("fetch", fetch);
        await queue.publish({ ...job, type: "PDF" });
        expect(fetch).toHaveBeenCalledOnce();
        const [url, options] = fetch.mock.calls[0];
        expect(String(url)).toContain(origin + path);
        expect(JSON.parse(String(options?.body))).toEqual(job);
        const headers = new Headers(options?.headers);
        expect(headers.get("Upstash-Retries")).toBe("2");
        expect(headers.get("Upstash-Timeout")).toBe("250s");
    });
});

