import { requireUserWorkspace } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { documentService } from "./document.service.js";
import { fileService } from "../files/file.service.js";
import type { DocumentAuditContext } from "./document.types.js";

interface DocumentResolverArgs {
    envelopeId?: unknown;
    input?: unknown;
    idempotencyKey?: unknown;
}

export const documentResolvers = {
    Query: {
        document(
            _parent: unknown,
            args: DocumentResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            return documentService.getDocument(user.id, args.envelopeId);
        },
    },
    Mutation: {
        addDocument(
            _parent: unknown,
            args: DocumentResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            const envelopeId = String(args.envelopeId);
            context.loaders.documentByEnvelope.clear(envelopeId);
            context.loaders.fieldsByDocument.clearAll();
            return documentService.addDocument(
                user.id,
                envelopeId,
                args.input,
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
        updateDocument(
            _parent: unknown,
            args: DocumentResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            const envelopeId = String(args.envelopeId);
            context.loaders.documentByEnvelope.clear(envelopeId);
            context.loaders.fieldsByDocument.clearAll();
            return documentService.updateDocument(
                user.id,
                envelopeId,
                args.input,
                getAuditContext(context)
            );
        },
        replaceDocument(
            _parent: unknown,
            args: DocumentResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            const envelopeId = String(args.envelopeId);
            context.loaders.documentByEnvelope.clear(envelopeId);
            context.loaders.fieldsByDocument.clearAll();
            return documentService.replaceDocument(
                user.id,
                envelopeId,
                args.input,
                getAuditContext(context)
            );
        },
        removeDocument(
            _parent: unknown,
            args: DocumentResolverArgs,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            const envelopeId = String(args.envelopeId);
            context.loaders.documentByEnvelope.clear(envelopeId);
            context.loaders.fieldsByDocument.clearAll();
            return documentService.removeDocument(
                user.id,
                envelopeId,
                args.input,
                getAuditContext(context)
            );
        },
    },
    Envelope: {
        async workingPdfDownloadUrl(
            parent: { id: string; creatorId: string; status: string },
            _args: unknown,
            context: GraphQLContext
        ) {
            const user = requireUserWorkspace(context.user);
            if (parent.status !== "DRAFT" || parent.creatorId !== user.id) return null;
            const document = await context.loaders.documentByEnvelope.load(parent.id);
            if (!document) return null;
            const grant = await fileService.requestDownload(user.id, document.sourceAssetId, getAuditContext(context));
            return grant.downloadUrl;
        },
        document(
            parent: { id: string },
            _args: unknown,
            context: GraphQLContext
        ) {
            return context.loaders.documentByEnvelope.load(parent.id);
        },
    },
};

const getAuditContext = (context: GraphQLContext): DocumentAuditContext => ({
    ...(context.req.ip && { ipAddress: context.req.ip }),
    ...(context.req.get("user-agent") && {
        userAgent: context.req.get("user-agent"),
    }),
    ...(typeof context.req.id === "string" && {
        requestId: context.req.id,
    }),
});
