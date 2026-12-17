import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "../../generated/prisma/client.js";

import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { databaseConnectionOptions } from "./connection.js";

// PostgreSQL connection pool
const pool = new Pool({
    ...databaseConnectionOptions(env),
    max: env.DB_POOL_MAX,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
});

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

    // Exclude sensitive credentials from default query results
    omit: {
        authIdentity: {
            password_hash: true,
        },
    },
});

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
