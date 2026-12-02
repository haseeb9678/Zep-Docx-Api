export const healthService = {

    getHealth() {

        return {
            success: true,
            message: "Zep Docx server is running successfully",
            uptime: process.uptime(),
            timestamp: new Date().toISOString(),
        };
    },
};