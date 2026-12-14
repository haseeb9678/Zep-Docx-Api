import { requireUserWorkspace } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { activityService } from "./activity.service.js";

interface ActivityArgs {
    envelopeId?: unknown;
    first?: unknown;
    after?: unknown;
    filter?: unknown;
}

export const activityResolvers = {
    Query: {
        envelopeActivity(_parent: unknown, args: ActivityArgs, context: GraphQLContext) {
            const user = requireUserWorkspace(context.user);
            return activityService.listEnvelopeActivity(user.id, args);
        },
    },
};
