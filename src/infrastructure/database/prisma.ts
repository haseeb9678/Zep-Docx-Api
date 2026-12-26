import { Pool, type PoolClient } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "../../generated/prisma/client.js";

import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { databasePoolOptions } from "./connection.js";
import { getRequestTiming, startRequestPhase } from "../../common/observability/request-performance.js";

type PoolCallback = Parameters<Pool["connect"]>[0];

class TimedPool extends Pool {
    override connect(): Promise<PoolClient>;
    override connect(callback: PoolCallback): void;
    override connect(callback?: PoolCallback): Promise<PoolClient> | void {
        const finish = startRequestPhase("poolAcquire");
        if (callback) {
            return super.connect((error, client, release) => {
                finish?.();
                callback(error, client, release);
            });
        }
        const pending = super.connect();
        return finish ? pending.finally(finish) : pending;
    }
}

// PostgreSQL connection pool
const PoolImplementation = env.PERFORMANCE_LOG_SAMPLE_RATE > 0 ? TimedPool : Pool;
const pool = new PoolImplementation(databasePoolOptions(env));

// Handle unexpected idle connection errors
pool.on("error", (error) => {
    logger.error(
        {
            code: (error as NodeJS.ErrnoException).code,
        },
        "Unexpected PostgreSQL connection error"
    );
});

// Prisma PostgreSQL adapter
const adapter = new PrismaPg(pool);

// Shared Prisma Client instance
export const prisma = new PrismaClient({
    adapter,
    ...(env.NODE_ENV === "development" && { transactionOptions: { maxWait: 10_000 } }),
    log: env.PERFORMANCE_LOG_SAMPLE_RATE > 0 ? [{ emit: "event", level: "query" }] : [],
});

if (env.PERFORMANCE_LOG_SAMPLE_RATE > 0) {
    prisma.$on("query", ({ duration }) => {
        const sample = getRequestTiming();
        if (sample) {
            sample.queryCount++;
            sample.queryMs += duration;
        }
    });
}

// Initialize and verify database connectivity
export const connectDatabase = async (): Promise<void> => {
    await prisma.$connect();

    await prisma.$queryRaw`SELECT 1`;

    logger.info("Prisma PostgreSQL database connected successfully");
};

// Gracefully close database connections
export const disconnectDatabase = async (): Promise<void> => {
    try {
        await prisma.$disconnect();
    } finally {
        await pool.end();
    }

    logger.info("Prisma PostgreSQL database disconnected successfully");
};
