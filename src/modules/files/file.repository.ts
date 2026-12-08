import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../infrastructure/database/prisma.js";

export const fileRepository = {
    findOwnedAsset(ownerId: string, assetId: string) {
        return prisma.fileAsset.findFirst({
            where: { id: assetId, ownerId, deletedAt: null },
        });
    },

    findOwnedAssetIncludingDeleted(ownerId: string, assetId: string) {
        return prisma.fileAsset.findFirst({
            where: { id: assetId, ownerId },
        });
    },

    updateOwnedAsset(
        where: Prisma.FileAssetWhereInput,
        data: Prisma.FileAssetUpdateManyMutationInput
    ) {
        return prisma.fileAsset.updateMany({ where, data });
    },
};
