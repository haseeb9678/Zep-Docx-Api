import { AppError } from "../../common/errors/app.error.js";
import { env } from "../../config/env.js";
import { createS3StorageProvider } from "./s3-storage.provider.js";
import type { StorageProvider } from "./storage.types.js";

let storageProvider: StorageProvider | undefined;

export const getStorageProvider = (): StorageProvider => {
    if (!env.STORAGE_ENABLED) {
        throw new AppError(
            "File storage is not enabled",
            503,
            "SERVICE_UNAVAILABLE"
        );
    }
    if (!env.STORAGE_BUCKET || !env.AWS_REGION) {
        throw new AppError(
            "File storage is not configured",
            503,
            "SERVICE_UNAVAILABLE"
        );
    }
    storageProvider ??= createS3StorageProvider(env.AWS_REGION);
    return storageProvider;
};
