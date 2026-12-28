import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import express from "express";
import type { APIGatewayProxyEvent, Context } from "aws-lambda";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), count: vi.fn() }));
vi.mock("../../infrastructure/database/prisma.js", () => ({
    prisma: { envelope: { findMany: mocks.findMany, count: mocks.count } },
}));
vi.mock("../../lambda-app.js", async () => {
    const { default: createExpress } = await import("express");
    return { default: createExpress() };
});

import { envelopeController } from "./envelope.controller.js";
import { envelopeService } from "./envelope.service.js";
import { createLambdaHandler } from "../../lambda.js";
import { corsMiddleware } from "../../common/middleware/cors.middleware.js";
import { env } from "../../config/env.js";

const ownerId = "15bd59b8-e132-4636-9558-1fa893b14044";
const envelope = {
    id: "82c3d20e-f51f-4565-8529-6da4c145bc47", creatorId: ownerId,
    title: "Agreement", subject: "Review and sign", message: null,
    status: "DRAFT", signingMode: "SEQUENTIAL", shareSubmittedFields: false,
    configurationVersion: 1, structuralVersion: 1, issuedConfigurationVersion: null,
    currentRevisionId: null, expiresAt: null, sentAt: null, completedAt: null, voidedAt: null,
    createdAt: new Date("2026-12-28T09:41:11.752Z"), updatedAt: new Date("2026-12-28T09:41:11.752Z"),
};

async function list(query: Record<string, string> = {}) {
    const response = {
        locals: { authenticatedUser: { id: ownerId, role: "USER", sessionId: "fixture-session" } },
        status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(),
    };
    await envelopeController.list({ query } as unknown as Request, response as unknown as Response);
    return response.json.mock.calls[0]![0].data;
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.findMany.mockResolvedValue([envelope]);
    mocks.count.mockResolvedValue(1);
});

describe("REST envelope list totals", () => {
    it("returns the numeric total and CORS headers through the Express/Lambda adapter", async () => {
        const app = express();
        app.use(corsMiddleware);
        // Authentication is a fixture; the real controller, service and repository run below it.
        app.use((_req, res, next) => {
            res.locals.authenticatedUser = { id: ownerId, role: "USER", sessionId: "fixture-session" };
            next();
        });
        app.get("/api/v1/envelopes", envelopeController.list);
        const origin = env.CORS_ALLOWED_ORIGINS[0]!;
        const response = await createLambdaHandler(app)({
            resource: "/{proxy+}", path: "/production/api/v1/envelopes", httpMethod: "GET",
            headers: { origin }, multiValueHeaders: {}, queryStringParameters: { first: "10" },
            body: null, isBase64Encoded: false,
            requestContext: { stage: "production", path: "/production/api/v1/envelopes",
                identity: { sourceIp: "203.0.113.8" } },
        } as unknown as APIGatewayProxyEvent, { awsRequestId: "envelope-count-fixture" } as Context);
        expect(response.statusCode).toBe(200);
        expect(JSON.parse(response.body)).toMatchObject({ success: true, data: { totalCount: 1 } });
        expect(response.multiValueHeaders?.["access-control-allow-origin"]).toEqual([origin]);
    });

    it("returns a numeric total with the default REST request", async () => {
        const result = await list({ first: "10" });
        expect(result.totalCount).toBe(1);
        expect(result.items).toHaveLength(1);
        expect(mocks.count).toHaveBeenCalledExactlyOnceWith({
            where: { creatorId: ownerId, deletedAt: null, status: undefined },
        });
    });

    it("counts all matching pages rather than the number of returned items", async () => {
        mocks.findMany.mockResolvedValue(Array.from({ length: 11 }, () => envelope));
        mocks.count.mockResolvedValue(25);
        const result = await list({ first: "10" });
        expect(result.totalCount).toBe(25);
        expect(result.items).toHaveLength(10);
        expect(result.pageInfo.hasNextPage).toBe(true);
    });

    it("returns zero instead of null when no owned envelopes match", async () => {
        mocks.findMany.mockResolvedValue([]);
        mocks.count.mockResolvedValue(0);
        expect(await list()).toMatchObject({ items: [], totalCount: 0 });
    });

    it("uses the same owner, deletion, status and search filters for both reads", async () => {
        await list({ status: "DRAFT", search: "  Agreement  " });
        const where = { creatorId: ownerId, deletedAt: null, status: "DRAFT",
            title: { contains: "Agreement", mode: "insensitive" } };
        expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
        expect(mocks.count).toHaveBeenCalledWith({ where });
    });

    it("does not apply the page cursor to the total count", async () => {
        const first = await list({ first: "1" });
        vi.clearAllMocks();
        mocks.findMany.mockResolvedValue([]);
        mocks.count.mockResolvedValue(25);
        expect(await list({ first: "1", after: first.pageInfo.endCursor })).toMatchObject({ totalCount: 25 });
        expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ OR: expect.any(Array) }) }));
        expect(mocks.count).toHaveBeenCalledWith({ where: { creatorId: ownerId, deletedAt: null, status: undefined } });
    });

    it("keeps explicit GraphQL-style count opt-in available", async () => {
        expect(await envelopeService.listMyEnvelopes(ownerId, { first: 10 })).toMatchObject({ totalCount: null });
        expect(mocks.count).not.toHaveBeenCalled();
    });

    it("does not replace a failed count query with a misleading zero", async () => {
        mocks.count.mockRejectedValueOnce(new Error("count unavailable"));
        await expect(list()).rejects.toThrow("count unavailable");
    });
});
