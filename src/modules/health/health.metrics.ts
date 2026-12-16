import os from "node:os";

import { env } from "../../config/env.js";

const SAMPLE_INTERVAL_MS = 5_000;
const HISTORY_LIMIT = 24;

const toMiB = (bytes: number): number =>
    Number((bytes / 1024 ** 2).toFixed(2));

const percentage = (used: number, total: number): number =>
    total > 0 ? Number(((used / total) * 100).toFixed(2)) : 0;

const getProcessMemory = () => {
    const memory = process.memoryUsage();
    return {
        rss: toMiB(memory.rss),
        heapTotal: toMiB(memory.heapTotal),
        heapUsed: toMiB(memory.heapUsed),
        external: toMiB(memory.external),
        arrayBuffers: toMiB(memory.arrayBuffers),
        heapUsage: percentage(memory.heapUsed, memory.heapTotal),
    };
};

let previousCpuUsage = process.cpuUsage();
let previousCpuTime = process.hrtime.bigint();
let processMemory = getProcessMemory();
let cpuUsage: number | null = null;
const history: Array<{ timestamp: string; rss: number; cpuUsage: number }> = [];

const sampleProcess = (): void => {
    const time = process.hrtime.bigint();
    const usage = process.cpuUsage();
    const elapsedMicroseconds = Number(time - previousCpuTime) / 1_000;
    const cpuMicroseconds =
        usage.user - previousCpuUsage.user + usage.system - previousCpuUsage.system;

    previousCpuUsage = usage;
    previousCpuTime = time;
    cpuUsage = percentage(cpuMicroseconds, elapsedMicroseconds);
    processMemory = getProcessMemory();
    history.push({
        timestamp: new Date().toISOString(),
        rss: processMemory.rss,
        cpuUsage,
    });
    if (history.length > HISTORY_LIMIT) history.shift();
};

if (env.NODE_ENV === "development") {
    setInterval(sampleProcess, SAMPLE_INTERVAL_MS).unref();
}

export const getServerMetrics = () => ({
    runtime: {
        nodeVersion: process.version,
        environment: env.NODE_ENV,
        platform: os.platform(),
        architecture: os.arch(),
        port: env.PORT,
        pid: process.pid,
        uptime: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
    },
    cpuUsage,
    processMemory,
    history: [...history],
    sampleIntervalSeconds: SAMPLE_INTERVAL_MS / 1_000,
});

export type ServerMetrics = ReturnType<typeof getServerMetrics>;
