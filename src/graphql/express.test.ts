import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";

import app from "../app.js";
import { initializeGraphQL } from "./express.js";

describe("Express deployment application", () => {
    let server: Server;
    let baseUrl: string;

    beforeAll(async () => {
        await initializeGraphQL();
        server = createServer(app);
        await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, "127.0.0.1", resolve);
        });
        const address = server.address();
        if (!address || typeof address === "string") {
            throw new Error("Test HTTP server did not bind to a TCP port");
        }
        baseUrl = `http://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
        const apollo = await initializeGraphQL();
        await apollo.stop();
        await new Promise<void>((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
        });
    });

    it("serves the homepage, health route, and GraphQL from the exported app", async () => {
        const [home, health, graphql] = await Promise.all([
            fetch(`${baseUrl}/`),
            fetch(`${baseUrl}/health`),
            fetch(`${baseUrl}/graphql`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                    query: "query { health { success message uptime timestamp } }",
                }),
            }),
        ]);
        const result = await graphql.json() as {
            data?: { health?: { success?: boolean } };
        };

        expect(home.status).toBe(200);
        expect(home.headers.get("content-security-policy")).toBeTruthy();
        expect(home.headers.get("cross-origin-opener-policy")).toBe("same-origin");
        expect(home.headers.get("x-content-type-options")).toBe("nosniff");
        expect(home.headers.get("x-powered-by")).toBeNull();
        expect(health.status).toBe(200);
        expect(health.headers.has("content-security-policy")).toBe(true);
        expect(graphql.status).toBe(200);
        expect(result.data?.health?.success).toBe(true);
    });
});
