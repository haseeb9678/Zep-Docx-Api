import { healthService } from "./health.service.js";

export const healthResolvers = {
    Query: {
        health: () => {
            return healthService.getHealth();
        },
    },
};