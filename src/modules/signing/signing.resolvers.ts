import { signingService } from "./signing.service.js";
import type { GraphQLContext } from "../../graphql/context.js";

interface SigningArgs {
    input?: unknown;
    signingCredential?: unknown;
    idempotencyKey?: unknown;
    enabled?: unknown;
}

export const signingResolvers = {
    Query: {
        signingContext(_parent: unknown, args: SigningArgs) {
            return signingService.getContext(args.signingCredential);
        },
        signingFields(_parent: unknown, args: SigningArgs) {
            return signingService.getFields(args.signingCredential);
        },
        signingDocumentDownloadUrl(_parent: unknown, args: SigningArgs, context: GraphQLContext) {
            return signingService.getDocumentDownloadUrl(args.signingCredential, getAuditContext(context));
        },
        validateSigningSubmission(_parent: unknown, args: SigningArgs) {
            return signingService.validateSubmission(args.signingCredential);
        },
    },
    Mutation: {
        async setSigningDraftSharing(_parent: unknown, args: SigningArgs, context: GraphQLContext) {
            const result = await signingService.setDraftSharing(args.signingCredential, args.enabled, getAuditContext(context));
            return result.shareSavedDrafts;
        },
        exchangeSigningInvitation(_parent: unknown, args: SigningArgs, context: GraphQLContext) {
            return signingService.exchangeInvitation(args.input, getAuditContext(context));
        },
        acceptElectronicConsent(_parent: unknown, args: SigningArgs, context: GraphQLContext) {
            return signingService.acceptConsent(args.input, getAuditContext(context));
        },
        requestSigningAssetUpload(_parent: unknown, args: SigningArgs, context: GraphQLContext) {
            return signingService.requestAssetUpload(args.input, getAuditContext(context));
        },
        confirmSigningAssetUpload(_parent: unknown, args: SigningArgs, context: GraphQLContext) {
            return signingService.confirmAssetUpload(args.input, getAuditContext(context));
        },
        createSignature(_parent: unknown, args: SigningArgs, context: GraphQLContext) {
            return signingService.createSignature(args.input, args.idempotencyKey, getAuditContext(context));
        },
        saveSigningFields(_parent: unknown, args: SigningArgs) {
            return signingService.saveFields(args.input, args.idempotencyKey);
        },
        submitSignature(_parent: unknown, args: SigningArgs, context: GraphQLContext) {
            return signingService.submitSignature(args.input, args.idempotencyKey, getAuditContext(context));
        },
        approveEnvelope(_parent: unknown, args: SigningArgs, context: GraphQLContext) {
            return signingService.approve(args.input, args.idempotencyKey, getAuditContext(context));
        },
        declineEnvelope(_parent: unknown, args: SigningArgs, context: GraphQLContext) {
            return signingService.decline(args.input, args.idempotencyKey, getAuditContext(context));
        },
        endSigningSession(_parent: unknown, args: SigningArgs) {
            return signingService.endSession(args.signingCredential);
        },
    },
    SigningAssetUploadResult: {
        requiredHeaders(parent: { requiredHeaders: Record<string, string> }) {
            return Object.entries(parent.requiredHeaders).map(([name, value]) => ({ name, value }));
        },
    },
};

const getAuditContext = (context: GraphQLContext) => ({
    ...(context.req.ip && { ipAddress: context.req.ip }),
    ...(context.req.get("user-agent") && { userAgent: context.req.get("user-agent") }),
    ...(typeof context.req.id === "string" && { requestId: context.req.id }),
});
