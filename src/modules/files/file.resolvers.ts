import { requireAuth } from "../../common/guards/auth.guard.js";
import { AppError } from "../../common/errors/app.error.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { fileService } from "./file.service.js";
import type { FileAuditContext } from "./file.types.js";

interface FileResolverArgs {
    id?: unknown;
    assetId?: unknown;
    input?: unknown;
}

export const fileResolvers = {
    Query: {
        async fileAsset(
            _parent: unknown,
            args: FileResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireAuth(context.user);
            if (user.role !== "USER") await fileService.requireOwnedProfilePhoto(user.id, args.id);
            return fileService.getOwnedAsset(user.id, args.id);
        },
    },
    Mutation: {
        requestFileUpload(
            _parent: unknown,
            args: FileResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireAuth(context.user);
            const isPhoto = args.input && typeof args.input === "object" && "purpose" in args.input && args.input.purpose === "PROFILE_PHOTO";
            if (user.role !== "USER" && !isPhoto) {
                throw new AppError("You do not have permission to upload this file", 403, "FORBIDDEN");
            }
            return fileService.requestUpload(
                user.id,
                args.input,
                getAuditContext(context)
            );
        },
        async confirmFileUpload(
            _parent: unknown,
            args: FileResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireAuth(context.user);
            if (user.role !== "USER") await fileService.requireOwnedProfilePhoto(user.id, args.assetId);
            return fileService.confirmUpload(
                user.id,
                args.assetId,
                getAuditContext(context)
            );
        },
        async requestFileDownload(
            _parent: unknown,
            args: FileResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireAuth(context.user);
            if (user.role !== "USER") await fileService.requireOwnedProfilePhoto(user.id, args.assetId);
            return fileService.requestDownload(
                user.id,
                args.assetId,
                getAuditContext(context)
            );
        },
        async cancelFileUpload(
            _parent: unknown,
            args: FileResolverArgs,
            context: GraphQLContext
        ): Promise<boolean> {
            const user = requireAuth(context.user);
            if (user.role !== "USER") await fileService.requireOwnedProfilePhoto(user.id, args.assetId);
            await fileService.cancelUpload(
                user.id,
                args.assetId,
                getAuditContext(context)
            );
            return true;
        },
    },
    FileUploadRequest: {
        requiredHeaders(
            parent: { requiredHeaders: Record<string, string> }
        ): Array<{ name: string; value: string }> {
            return Object.entries(parent.requiredHeaders).map(([name, value]) => ({
                name,
                value,
            }));
        },
    },
};

const getAuditContext = (context: GraphQLContext): FileAuditContext => ({
    ...(context.req.ip && { ipAddress: context.req.ip }),
    ...(context.req.get("user-agent") && {
        userAgent: context.req.get("user-agent"),
    }),
    ...(typeof context.req.id === "string" && {
        requestId: context.req.id,
    }),
});
