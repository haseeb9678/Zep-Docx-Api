export const healthService = {

    getHealth() {

        return {
            success: true,
            message: "Zep-Dot server is running successfully",
            uptime: process.uptime(),
            timestamp: new Date().toISOString(),
        };
    },
};