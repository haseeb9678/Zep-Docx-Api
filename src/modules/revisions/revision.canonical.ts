import { createHash } from "node:crypto";

export const stableSerialize = (value: unknown): string =>
    JSON.stringify(sortValue(value));

export const sha256Canonical = (value: unknown): string =>
    createHash("sha256").update(stableSerialize(value), "utf8").digest("hex");

const sortValue = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortValue);
    if (value === null || typeof value !== "object") return value;
    const record = value as Record<string, unknown>;
    return Object.keys(record).sort().reduce<Record<string, unknown>>(
        (sorted, key) => {
            sorted[key] = sortValue(record[key]);
            return sorted;
        },
        {}
    );
};

export const canonicalDate = (value: Date | null | undefined): string | null =>
    value ? value.toISOString() : null;
