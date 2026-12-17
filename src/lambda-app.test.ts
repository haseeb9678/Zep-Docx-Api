import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import app from "./lambda-app.js";
import { env } from "./config/env.js";
import { prisma } from "./infrastructure/database/prisma.js";

describe("restricted Lambda API", () => {
    let server: Server;
    let baseUrl: string;

    beforeAll(async () => {
        server = createServer(app);
        await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, "127.0.0.1", resolve);
        });
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Test server did not bind.");
        baseUrl = `http://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
        if (server?.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    });

    it("serves REST health and only the GraphQL health success field", async () => {
        const rest = await fetch(`${baseUrl}/health`);
        expect(rest.status).toBe(200);
        expect(await rest.json()).toMatchObject({ success: true });

        const graphql = await fetch(`${baseUrl}/graphql`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ query: "{ health { success } }" }),
        });
        expect(graphql.status).toBe(200);
        expect(await graphql.json()).toMatchObject({ data: { health: { success: true } } });
    });

    it("rejects mutations, unrelated GraphQL fields, batching, and other REST paths", async () => {
        for (const body of [
            { query: "mutation { _empty }" },
            { query: "{ health { success } _empty }" },
            [{ query: "{ health { success } }" }],
        ]) {
            const response = await fetch(`${baseUrl}/graphql`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
            });
            expect(response.status).toBe(403);
        }
        expect((await fetch(`${baseUrl}/api/v1/envelopes`)).status).toBe(404);
    });

    it("requires the health probe bearer token before touching the database", async () => {
        const response = await fetch(`${baseUrl}/health/db`);
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ success: false });
    });

    it("runs only the connectivity query and hides database errors", async () => {
        const priorToken = env.DB_HEALTH_TOKEN;
        env.DB_HEALTH_TOKEN = "fixture-health-token";
        const query = vi.spyOn(prisma, "$queryRaw").mockResolvedValue([] as never);
        try {
            const ok = await fetch(`${baseUrl}/health/db`, {
                headers: { authorization: "Bearer fixture-health-token" },
            });
            expect(ok.status).toBe(200);
            expect(await ok.json()).toEqual({ success: true });
            expect(query).toHaveBeenCalledOnce();

            query.mockRejectedValueOnce(new Error("sensitive database detail"));
            const failed = await fetch(`${baseUrl}/health/db`, {
                headers: { authorization: "Bearer fixture-health-token" },
            });
            expect(failed.status).toBe(503);
            expect(await failed.text()).not.toContain("sensitive database detail");
        } finally {
            query.mockRestore();
            if (priorToken === undefined) delete env.DB_HEALTH_TOKEN;
            else env.DB_HEALTH_TOKEN = priorToken;
        }
    });
});
