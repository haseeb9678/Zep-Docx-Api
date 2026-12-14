import { requireUserWorkspace } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { finalizationService } from "./finalization.service.js";

interface Args {
    envelopeId?: unknown;
    revisionId?: unknown;
    artifactType?: unknown;
    attachment?: unknown;
    sha256?: unknown;
    idempotencyKey?: unknown;
    accessToken?: unknown;
}

export const finalizationResolvers = {
    Query: {
        finalizationStatus(_parent: unknown, args: Args, context: GraphQLContext) {
            const user = requireUserWorkspace(context.user);
            return finalizationService.getStatus(user.id, args.envelopeId, args.revisionId);
        },
        envelopeArtifacts(_parent: unknown, args: Args, context: GraphQLContext) {
            const user = requireUserWorkspace(context.user);
            return finalizationService.listArtifacts(user.id, args.envelopeId, args.revisionId);
        },
        signedDocumentDownloadUrl(_parent: unknown, args: Args, context: GraphQLContext) {
            const user = requireUserWorkspace(context.user);
            return finalizationService.getDownloadUrl(
                user.id,
                args.envelopeId,
                args.revisionId,
                "SIGNED_PDF",
                args.attachment === true,
            );
        },
        auditCertificateDownloadUrl(_parent: unknown, args: Args, context: GraphQLContext) {
            const user = requireUserWorkspace(context.user);
            return finalizationService.getDownloadUrl(
                user.id,
                args.envelopeId,
                args.revisionId,
                "AUDIT_CERTIFICATE",
                args.attachment === true,
            );
        },
        verifyDocumentIntegrity(_parent: unknown, args: Args, context: GraphQLContext) {
            const user = requireUserWorkspace(context.user);
            return finalizationService.verifyIntegrity(
                user.id,
                args.envelopeId,
                args.revisionId,
                args.artifactType as "SIGNED_PDF" | "AUDIT_CERTIFICATE",
                args.sha256
            );
        },
        completionLinkInfo(_parent: unknown, args: Args, context: GraphQLContext) {
            context.res.setHeader("Cache-Control", "no-store");
            return finalizationService.getCompletionLinkInfo(args.accessToken);
        },
        completionArtifactDownloadUrl(_parent: unknown, args: Args, context: GraphQLContext) {
            context.res.setHeader("Cache-Control", "no-store");
            return finalizationService.getCompletionArtifactDownloadUrl(
                args.accessToken,
                args.artifactType,
                args.attachment !== false,
            );
        },
    },
    Mutation: {
        retryFinalization(_parent: unknown, args: Args, context: GraphQLContext) {
            const user = requireUserWorkspace(context.user);
            return finalizationService.retry(
                user.id,
                args.envelopeId,
                args.revisionId,
                args.idempotencyKey
            );
        },
    },
};
