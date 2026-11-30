import { createServer } from "node:http";

import { expressMiddleware } from "@as-integrations/express5";

import app from "./app.js";

import { env } from "./config/env.js";
import { logger } from "./config/logger.js";

import { createApolloServer } from "./graphql/apollo.js";
import { createContext } from "./graphql/context.js";

import {
    connectDatabase,
    disconnectDatabase,
} from "./infrastructure/database/prisma.js";
import { notFoundMiddleware } from "./common/middleware/not-found.middleware.js";
import { errorMiddleware } from "./common/middleware/error.middleware.js";

const startServer = async () => {
    // Verify database connectivity
    await connectDatabase();

    // Create HTTP server
    const httpServer = createServer(app);

    // Initialize Apollo Server
    const apolloServer = createApolloServer(httpServer);

    await apolloServer.start();

    // Register GraphQL endpoint
    app.use(
        "/graphql",
        expressMiddleware(apolloServer, {
            context: createContext,
        })
    );

    // Handle unmatched routes
    app.use(notFoundMiddleware);

    // Global REST error handler
    app.use(errorMiddleware);

    let isShuttingDown = false;

    // Graceful shutdown
    const shutdown = async (signal: string) => {
        if (isShuttingDown) return;

        isShuttingDown = true;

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
                port: env.PORT,
                server: `http://localhost:${env.PORT}`,
                graphql: `http://localhost:${env.PORT}/graphql`,
                health: `http://localhost:${env.PORT}/health`,
            },
            "Zep-Dot server started successfully"
        );
    });

    // Handle termination signals
    process.once("SIGTERM", () => void shutdown("SIGTERM"));

    process.once("SIGINT", () => void shutdown("SIGINT"));
};

// Bootstrap application
startServer().catch(async () => {
    logger.fatal("Failed to start Zep-Dot server");

    try {
        await disconnectDatabase();
    } finally {
        process.exit(1);
    }
});