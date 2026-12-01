import { requireAuth } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { registerSchema, loginSchema, changePasswordSchema, resetPasswordSchema, emailTokenSchema, revokeSessionSchema, forgotPasswordSchema, unlinkIdentitySchema } from "./auth.validation.js";
import { authService } from "./auth.service.js";

export const authResolvers = {
    Query: {
        mySessions(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return authService.mySessions(user.id, user.sessionId);
        },
        myAuthIdentities(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return authService.myAuthIdentities(user.id);
        },
    },
    Mutation: {
        async register(_parent: unknown, args: { input: unknown }, context: GraphQLContext) {
            const input = registerSchema.parse(args.input);
            return authService.register(input, context.req, context.res);
        },
        async login(_parent: unknown, args: { input: unknown }, context: GraphQLContext) {
            const input = loginSchema.parse(args.input);
            return authService.login(input, context.req, context.res);
        },
        async refreshToken(_parent: unknown, _args: unknown, context: GraphQLContext) {
            return authService.refresh(context.req, context.res);
        },
        async verifyEmail(_parent: unknown, args: { token: string }) {
            const input = emailTokenSchema.parse({ token: args.token });
            await authService.verifyEmail(input.token);
            return true;
        },
        async resendVerificationEmail(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const user = requireAuth(context.user);
            await authService.resendVerificationEmail(user.id);
            return true;
        },
        async forgotPassword(_parent: unknown, args: { email: string }) {
            const input = forgotPasswordSchema.parse({ email: args.email });
            return authService.forgotPassword(input.email);
        },
        async resetPassword(_parent: unknown, args: { input: unknown }) {
            const input = resetPasswordSchema.parse(args.input);
            await authService.resetPassword(input.token, input.newPassword);
            return true;
        },
        async logout(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const user = requireAuth(context.user);
            await authService.logout(user.id, user.sessionId, context.res);
            return true;
        },
        async logoutAll(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const user = requireAuth(context.user);
            await authService.logoutAll(user.id, context.res);
            return true;
        },
        async revokeSession(_parent: unknown, args: { sessionId: string }, context: GraphQLContext) {
            const user = requireAuth(context.user);
            const input = revokeSessionSchema.parse({ sessionId: args.sessionId });
            await authService.revokeSession(user.id, input.sessionId);
            return true;
        },
        async changePassword(_parent: unknown, args: { input: unknown }, context: GraphQLContext) {
            const user = requireAuth(context.user);
            const input = changePasswordSchema.parse(args.input);
            await authService.changePassword(user.id, input.currentPassword, input.newPassword, context.res);
            return true;
        },
        async unlinkIdentity(_parent: unknown, args: { provider: string }, context: GraphQLContext) {
            const user = requireAuth(context.user);
            const input = unlinkIdentitySchema.parse({ provider: args.provider });
            await authService.unlinkIdentity(user.id, input.provider);
            return true;
        },
    },
    AuthSession: {
        ipAddress(parent: { ipAddress: string | null }) { return parent.ipAddress; },
        userAgent(parent: { userAgent: string | null }) { return parent.userAgent; },
        createdAt(parent: { createdAt: Date }) { return parent.createdAt.toISOString(); },
        expiresAt(parent: { expiresAt: Date }) { return parent.expiresAt.toISOString(); },
    },
};
