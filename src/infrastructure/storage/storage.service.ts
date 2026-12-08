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
    if (!env.STORAGE_BUCKET || !env.STORAGE_REGION) {
        throw new AppError(
            "File storage is not configured",
            503,
            "SERVICE_UNAVAILABLE"
        );
    }
    storageProvider ??= createS3StorageProvider({
        endpoint: env.STORAGE_ENDPOINT,
        region: env.STORAGE_REGION,
        forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
        accessKeyId: env.STORAGE_ACCESS_KEY_ID,
        secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
    });
    return storageProvider;
};
