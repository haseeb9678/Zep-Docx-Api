import { requireUserWorkspace } from "../../common/guards/auth.guard.js";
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
        fileAsset(
            _parent: unknown,
            args: FileResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return fileService.getOwnedAsset(user.id, args.id);
        },
    },
    Mutation: {
        requestFileUpload(
            _parent: unknown,
            args: FileResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return fileService.requestUpload(
                user.id,
                args.input,
                getAuditContext(context)
            );
        },
        confirmFileUpload(
            _parent: unknown,
            args: FileResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return fileService.confirmUpload(
                user.id,
                args.assetId,
                getAuditContext(context)
            );
        },
        requestFileDownload(
            _parent: unknown,
            args: FileResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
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
            const user = requireUserWorkspace(context.user);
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
