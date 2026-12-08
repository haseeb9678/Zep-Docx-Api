import { requireAuth } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { templateService } from "./template.service.js";

interface TemplateArgs {
    id?: unknown;
    templateId?: unknown;
    input?: unknown;
    idempotencyKey?: unknown;
    first?: unknown;
    after?: unknown;
    status?: unknown;
    search?: unknown;
}

export const templateResolvers = {
    Query: {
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
