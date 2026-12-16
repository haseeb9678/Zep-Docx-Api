import { afterEach, expect, it, vi } from "vitest";

import { getHealthTemplate } from "./health.template.js";

vi.mock("../../config/env.js", () => ({
    env: { NODE_ENV: "development", PORT: 7000 },
}));

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it("charts the API process RSS and CPU over independently sampled intervals", async () => {
    vi.useFakeTimers({ now: 0, toFake: ["Date", "setInterval", "clearInterval"] });
    vi.spyOn(process.hrtime, "bigint").mockImplementation(() => BigInt(Date.now()) * 1_000_000n);
    const cpuUsage = vi.spyOn(process, "cpuUsage").mockImplementation(() => ({
        user: Date.now() * 1_250,
        system: Date.now() * 250,
    }));
    const memory = {
        rss: 128 * 1024 ** 2,
        heapTotal: 64 * 1024 ** 2,
        heapUsed: 32 * 1024 ** 2,
        external: 8 * 1024 ** 2,
        arrayBuffers: 4 * 1024 ** 2,
    };
    vi.spyOn(process, "memoryUsage").mockImplementation(() => memory);
    const { getServerMetrics } = await import("./health.metrics.js");

    expect(getServerMetrics().cpuUsage).toBeNull();
    expect(getHealthTemplate(getServerMetrics())).toContain("Waiting for the first sample.");

    vi.advanceTimersByTime(5_000);
    const { history, processMemory } = getServerMetrics();
    const measurements = cpuUsage.mock.calls.length;
    expect(history).toEqual([{ timestamp: "1970-01-01T00:00:05.000Z", cpuUsage: 150, rss: 128 }]);
    expect(processMemory).toMatchObject({ rss: 128, heapUsed: 32, heapUsage: 50 });
    expect(getServerMetrics().history).toEqual(history);
    expect(cpuUsage).toHaveBeenCalledTimes(measurements);

    memory.rss = 144 * 1024 ** 2;
    vi.advanceTimersByTime(24 * 5_000);
    const metrics = getServerMetrics();
    expect(metrics.history).toHaveLength(24);
    expect(metrics.history.at(-1)).toMatchObject({ rss: 144, cpuUsage: 150 });
    const html = getHealthTemplate(metrics);
    expect(html).toContain("144 MiB");
    expect(html).toContain("Peak 150%.");
    expect(html).not.toMatch(/System Memory|Available System RAM|Filesystem Storage/);
});
