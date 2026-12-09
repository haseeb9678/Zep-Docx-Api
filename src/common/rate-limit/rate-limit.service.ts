import {
    RateLimiterMemory,
    RateLimiterRes,
} from "rate-limiter-flexible";

import { AppError } from "../errors/app.error.js";

interface RateLimitOptions {
    keyPrefix: string;
    points: number;
    duration: number;
}

export class RateLimitService {
    private readonly limiter: RateLimiterMemory;

    constructor(options: RateLimitOptions) {
        this.limiter = new RateLimiterMemory({
            keyPrefix: options.keyPrefix,
            points: options.points,
            duration: options.duration,
        });
    }

    // Consume one or more rate-limit points
    async consume(
        key: string,
        points = 1
    ): Promise<void> {
        try {
            await this.limiter.consume(key, points);
        } catch (error: unknown) {
            if (error instanceof RateLimiterRes) {
                throw new AppError(
                    "Too many attempts. Please try again later.",
                    429,
                    "TOO_MANY_REQUESTS",
                    { retryAfterSeconds: Math.max(1, Math.ceil(error.msBeforeNext / 1_000)) },
                );
            }

            throw error;
        }
    }

    // Retrieve current rate-limit information
    async get(key: string) {
        return this.limiter.get(key);
    }

    // Reset the rate limit for a specific key
    async reset(key: string): Promise<void> {
        await this.limiter.delete(key);
    }
}
