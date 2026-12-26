import { createServer } from "node:http";

import app from "./app.js";

import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { emailRuntimeSummary } from "./config/email-runtime.js";
import { startDevelopmentFileWorker } from "./workers/development-file.worker.js";
import { startDevelopmentEmailWorker } from "./workers/development-email.worker.js";

import { initializeGraphQL } from "./graphql/express.js";

import {
    connectDatabase,
    disconnectDatabase,
} from "./infrastructure/database/prisma.js";

const startServer = async () => {
    // Verify database connectivity
    try {
        await connectDatabase();
    } catch {
        logger.fatal(env.NODE_ENV === "development"
            ? "Cannot connect to private RDS. Start npm run db:tunnel and verify the development login and TLS configuration."
            : "Cannot connect to the configured private RDS database.");
        await disconnectDatabase().catch(() => {});
        process.exit(1);
    }

    const stopFileWorker = startDevelopmentFileWorker();
    const stopEmailWorker = startDevelopmentEmailWorker();

    // Create HTTP server
    const httpServer = createServer(app);

    // Initialize Apollo Server
    const apolloServer = await initializeGraphQL(httpServer);

    let isShuttingDown = false;

    // Graceful shutdown
    const shutdown = async (signal: string) => {
        if (isShuttingDown) return;

        isShuttingDown = true;
        stopFileWorker();
        const emailWorkerStopped = stopEmailWorker();

        logger.info({ signal }, "Shutting down server");

        try {
            await apolloServer.stop();
        } catch (error) {
            logger.error(
                { err: error },
                "HTTP shutdown failed"
            );

            process.exitCode = 1;
        } finally {
            try {
                await emailWorkerStopped;
                await disconnectDatabase();
            } catch {
                logger.error("Database shutdown failed");

                process.exitCode = 1;
            }
        }

        logger.info("Shutdown completed");
    };

    // Handle HTTP server errors
    httpServer.on("error", (error) => {
        logger.fatal({ err: error }, "HTTP server error");

        process.exitCode = 1;

        void shutdown("HTTP_SERVER_ERROR");
    });

    // Start server
    httpServer.listen(env.PORT, "0.0.0.0", () => {
        logger.info(
            {
                environment: env.NODE_ENV,
                ...emailRuntimeSummary(),
                port: env.PORT,
                server: `http://localhost:${env.PORT}`,
                graphql: `http://localhost:${env.PORT}/graphql`,
                health: `http://localhost:${env.PORT}/health`,
            },
            "Zep Docx server started successfully"
        );
    });

    // Handle termination signals
    process.once("SIGTERM", () => void shutdown("SIGTERM"));

    process.once("SIGINT", () => void shutdown("SIGINT"));
};

// Bootstrap application
startServer().catch(async () => {
    logger.fatal("Failed to start Zep Docx server");

    try {
        await disconnectDatabase();
    } finally {
        process.exit(1);
    }
});
