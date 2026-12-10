import { requireAuth } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { templateService } from "./template.service.js";

interface TemplateArgs {
    id?: unknown;
    recipientId?: unknown;
    recipientIds?: unknown;
    sourceAssetId?: unknown;
    templateId?: unknown;
    input?: unknown;
    idempotencyKey?: unknown;
    first?: unknown;
    after?: unknown;
    status?: unknown;
    search?: unknown;
    sort?: unknown;
}

export const templateResolvers = {
    Query: {
        templatePreparation: (_: unknown, args: TemplateArgs, context: GraphQLContext) =>
            templateService.preparation(requireAuth(context.user).id, args.id),
        myTemplates(_parent: unknown, args: TemplateArgs, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return templateService.listTemplates(user.id, args);
        },
        template(_parent: unknown, args: TemplateArgs, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return templateService.getTemplate(user.id, args.id);
        },
    },
    Mutation: {
        attachTemplateDocument: (_: unknown, args: TemplateArgs, context: GraphQLContext) =>
            templateService.attachDocument(requireAuth(context.user).id, args.id, { sourceAssetId: args.sourceAssetId }),
        addTemplateRecipient: (_: unknown, args: TemplateArgs, context: GraphQLContext) =>
            templateService.addRecipient(requireAuth(context.user).id, args.id, args.input),
        updateTemplateRecipient: (_: unknown, args: TemplateArgs, context: GraphQLContext) =>
            templateService.updateRecipient(requireAuth(context.user).id, args.id, args.recipientId, args.input),
        removeTemplateRecipient: (_: unknown, args: TemplateArgs, context: GraphQLContext) =>
            templateService.removeRecipient(requireAuth(context.user).id, args.id, args.recipientId, args.input),
        reorderTemplateRecipients: (_: unknown, args: TemplateArgs, context: GraphQLContext) =>
            templateService.reorderRecipients(requireAuth(context.user).id, args.id, { recipientIds: args.recipientIds }),
        saveTemplateFields: (_: unknown, args: TemplateArgs, context: GraphQLContext) =>
            templateService.saveFields(requireAuth(context.user).id, args.id, args.input, args.idempotencyKey),
        createTemplate(_parent: unknown, args: TemplateArgs, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return templateService.createTemplate(
                user.id,
                args.input,
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
        updateTemplate(_parent: unknown, args: TemplateArgs, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return templateService.updateTemplate(
                user.id,
                args.id,
                args.input,
                getAuditContext(context)
            );
        },
        async deleteTemplate(_parent: unknown, args: TemplateArgs, context: GraphQLContext) {
            const user = requireAuth(context.user);
            await templateService.deleteTemplate(
                user.id,
                args.id,
                getAuditContext(context)
            );
            return true;
        },
        duplicateTemplate(_parent: unknown, args: TemplateArgs, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return templateService.duplicateTemplate(
                user.id,
                args.id,
                args.input,
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
        validateTemplate(_parent: unknown, args: TemplateArgs, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return templateService.validateTemplate(user.id, args.id);
        },
        createEnvelopeFromTemplate(_parent: unknown, args: TemplateArgs, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return templateService.createEnvelopeFromTemplate(
                user.id,
                { ...(args.input as object), templateId: args.templateId },
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
        saveEnvelopeAsTemplate(_parent: unknown, args: TemplateArgs, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return templateService.saveEnvelopeAsTemplate(
                user.id,
                args.input,
                args.idempotencyKey,
                getAuditContext(context)
            );
        },
    },
};

const getAuditContext = (context: GraphQLContext) => ({
    ...(context.req.ip && { ipAddress: context.req.ip }),
    ...(context.req.get("user-agent") && { userAgent: context.req.get("user-agent") }),
    ...(typeof context.req.id === "string" && { requestId: context.req.id }),
});
