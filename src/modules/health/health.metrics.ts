import os from "node:os";
import { statfs } from "node:fs/promises";

import { env } from "../../config/env.js";

// Previous CPU measurement
let previousCpuUsage = process.cpuUsage();
let previousCpuTime = process.hrtime.bigint();

// Convert bytes into megabytes
const toMB = (bytes: number): number =>
    Number((bytes / 1024 ** 2).toFixed(2));

// Convert bytes into gigabytes
const toGB = (bytes: number): number =>
    Number((bytes / 1024 ** 3).toFixed(2));

// Calculate percentage
const percentage = (
    used: number,
    total: number
): number => {
    if (total <= 0) return 0;

    return Number(((used / total) * 100).toFixed(2));
};

// Calculate process CPU utilization
const getCpuUsage = (): number => {
    const currentCpuUsage = process.cpuUsage();
    const currentTime = process.hrtime.bigint();

    const elapsedMicroseconds =
        Number(currentTime - previousCpuTime) / 1000;

    const usedMicroseconds =
        currentCpuUsage.user -
        previousCpuUsage.user +
        currentCpuUsage.system -
        previousCpuUsage.system;

    previousCpuUsage = currentCpuUsage;
    previousCpuTime = currentTime;

    return percentage(
        usedMicroseconds,
        elapsedMicroseconds
    );
};

// Collect server metrics
export const getServerMetrics = async () => {
    const memory = process.memoryUsage();

    const totalMemory = os.totalmem();
    const freeMemory = os.freemem();
    const usedMemory = totalMemory - freeMemory;

    const cpuUsage = getCpuUsage();

    // Storage volume containing the application
    const disk = await statfs(process.cwd());

    const totalStorage = disk.blocks * disk.bsize;
    const freeStorage = disk.bavail * disk.bsize;
    const usedStorage = totalStorage - freeStorage;

    return {
        application: "Zep Docx API",
        status: "RUNNING",

        runtime: {
            nodeVersion: process.version,
            environment: env.NODE_ENV,
            platform: os.platform(),
            architecture: os.arch(),
            port: env.PORT,
            uptime: Math.floor(process.uptime()),
            timestamp: new Date().toISOString(),
        },

        cpu: {
            cores: os.availableParallelism(),
            usage: cpuUsage,
        },

        processMemory: {
            rss: toMB(memory.rss),
            heapTotal: toMB(memory.heapTotal),
            heapUsed: toMB(memory.heapUsed),
            external: toMB(memory.external),
            arrayBuffers: toMB(memory.arrayBuffers),

            heapUsage: percentage(
                memory.heapUsed,
                memory.heapTotal
            ),
        },

        systemMemory: {
            total: toGB(totalMemory),
            used: toGB(usedMemory),
            free: toGB(freeMemory),

            usage: percentage(
                usedMemory,
                totalMemory
            ),
        },

        storage: {
            total: toGB(totalStorage),
            used: toGB(usedStorage),
            free: toGB(freeStorage),

            usage: percentage(
                usedStorage,
                totalStorage
            ),
        },
    };
};

// Automatically infer metrics type
export type ServerMetrics = Awaited<
    ReturnType<typeof getServerMetrics>
>;