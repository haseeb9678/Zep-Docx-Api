import express from "express";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createOutboxCronRouter } from "./outbox-cron.routes.js";

describe("outbox cron route", () => {
    let server: Server | undefined;

    afterEach(async () => {
        if (!server) return;
        await new Promise<void>((resolve, reject) => {
            server!.close((error) => error ? reject(error) : resolve());
        });
        server = undefined;
    });

    const startServer = async (secret: string | undefined, processBatch: () => Promise<number>) => {
        const app = express();
        app.use(createOutboxCronRouter(secret, processBatch));
        server = createServer(app);
        await new Promise<void>((resolve, reject) => {
            server!.once("error", reject);
            server!.listen(0, "127.0.0.1", resolve);
        });
        const address = server.address();
        if (!address || typeof address === "string") {
            throw new Error("Test HTTP server did not bind to a TCP port");
        }
        return `http://127.0.0.1:${address.port}`;
    };

    it("only processes a batch when the configured bearer secret matches", async () => {
        const processBatch = vi.fn<() => Promise<number>>().mockResolvedValue(2);
        const baseUrl = await startServer("cron-test-secret", processBatch);

        const unauthorized = await fetch(baseUrl);
        expect(unauthorized.status).toBe(401);
        expect(processBatch).not.toHaveBeenCalled();

        const authorized = await fetch(baseUrl, {
            headers: { authorization: "Bearer cron-test-secret" },
        });
        expect(authorized.status).toBe(200);
        await expect(authorized.json()).resolves.toMatchObject({
            success: true,
            data: { processed: 2 },
        });
        expect(processBatch).toHaveBeenCalledOnce();
    });

    it("returns service unavailable when no cron secret is configured", async () => {
        const processBatch = vi.fn<() => Promise<number>>().mockResolvedValue(0);
        const baseUrl = await startServer(undefined, processBatch);

        const response = await fetch(baseUrl, {
            headers: { authorization: "Bearer anything" },
        });
        expect(response.status).toBe(503);
        expect(processBatch).not.toHaveBeenCalled();
    });
});
