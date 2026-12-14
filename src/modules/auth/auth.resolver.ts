import { requireAuth, requireUserWorkspace } from "../../common/guards/auth.guard.js";
import type { GraphQLContext } from "../../graphql/context.js";
import { registerSchema, loginSchema, changePasswordSchema, requestPasswordChangeCodeSchema, resetPasswordSchema, emailTokenSchema, revokeSessionSchema, forgotPasswordSchema, unlinkIdentitySchema, authOtpChallengeSchema, authOtpVerificationSchema } from "./auth.validation.js";
import { authService, requestIp } from "./auth.service.js";
import { accountRecoveryService } from "./account-recovery.service.js";
import { enforceAccountCodeRequestLimit, enforceAuthOtpVerificationRateLimit, getAccountRateLimitKey } from "../../common/rate-limit/auth.rate-limit.js";

export const authResolvers = {
    Query: {
        mySessions(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const user = requireUserWorkspace(context.user);
            return authService.mySessions(user.id, user.sessionId);
        },
        myAuthIdentities(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const user = requireUserWorkspace(context.user);
            return authService.myAuthIdentities(user.id);
        },
    },
    Mutation: {
        async register(_parent: unknown, args: { input: unknown }, context: GraphQLContext) {
            const input = registerSchema.parse(args.input);
            await enforceAccountCodeRequestLimit(requestIp(context.req), input.email, "verify");
            return authService.register(input);
        },
        async login(_parent: unknown, args: { input: unknown }, context: GraphQLContext) {
            const input = loginSchema.parse(args.input);
            return authService.login(input, context.req);
        },
        async signIn(_parent: unknown, args: { input: unknown }, context: GraphQLContext) {
            return authService.signIn(loginSchema.parse(args.input), context.req, context.res);
        },
        async verifyAuthOtp(_parent: unknown, args: { challengeId: string; code: string }, context: GraphQLContext) {
            const input = authOtpVerificationSchema.parse(args);
            return authService.verifyAuthOtp(input.challengeId, input.code, context.req, context.res);
        },
        async resendAuthOtp(_parent: unknown, args: { challengeId: string }, context: GraphQLContext) {
            const input = authOtpChallengeSchema.parse(args);
            return authService.resendAuthOtp(input.challengeId, context.req);
        },
        async refreshToken(_parent: unknown, _args: unknown, context: GraphQLContext) {
            return authService.refresh(context.req, context.res);
        },
        async verifyEmail(_parent: unknown, args: { token: string }, context: GraphQLContext) {
            const input = emailTokenSchema.parse({ token: args.token });
            await enforceAuthOtpVerificationRateLimit(requestIp(context.req), "email-link:" + getAccountRateLimitKey(input.token));
            await authService.verifyEmail(input.token);
            return true;
        },
        async resendVerificationEmail(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const user = requireAuth(context.user);
            await enforceAccountCodeRequestLimit(requestIp(context.req), user.id, "verify");
            await authService.resendVerificationEmail(user.id);
            return true;
        },
        async forgotPassword(_parent: unknown, args: { email: string }, context: GraphQLContext) {
            const input = forgotPasswordSchema.parse({ email: args.email });
            await enforceAccountCodeRequestLimit(requestIp(context.req), input.email, "reset");
            return authService.forgotPassword(input.email);
        },
        requestPasswordResetCode(_parent: unknown, args: { email: string }, context: GraphQLContext) {
            return accountRecoveryService.requestPasswordCode(forgotPasswordSchema.parse(args).email, context.req);
        },
        verifyPasswordResetCode(_parent: unknown, args: { challengeId: string; code: string }, context: GraphQLContext) {
            const { challengeId, code } = authOtpVerificationSchema.parse(args);
            return accountRecoveryService.verifyPasswordCode(challengeId, code, context.req);
        },
        requestEmailVerificationCode(_parent: unknown, _args: unknown, context: GraphQLContext) {
            return accountRecoveryService.requestEmailCode(
                requireAuth(context.user ?? context.unverifiedUser ?? null).id,
                context.req
            );
        },
        verifyEmailCode(_parent: unknown, args: { challengeId: string; code: string }, context: GraphQLContext) {
            const { challengeId, code } = authOtpVerificationSchema.parse(args);
            return accountRecoveryService.verifyEmailCode(
                requireAuth(context.user ?? context.unverifiedUser ?? null).id,
                challengeId,
                code,
                context.req
            );
        },
        async resetPassword(_parent: unknown, args: { input: unknown }, context: GraphQLContext) {
            const input = resetPasswordSchema.parse(args.input);
            await enforceAuthOtpVerificationRateLimit(requestIp(context.req), "reset-token:" + getAccountRateLimitKey(input.token));
            await authService.resetPassword(input.token, input.newPassword);
            return true;
        },
        async logout(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const user = requireAuth(context.user ?? context.unverifiedUser ?? null);
            await authService.logout(user.id, user.sessionId, context.res);
            return true;
        },
        async logoutAll(_parent: unknown, _args: unknown, context: GraphQLContext) {
            const user = requireAuth(context.user ?? context.unverifiedUser ?? null);
            await authService.logoutAll(user.id, context.res);
            return true;
        },
        async revokeSession(_parent: unknown, args: { sessionId: string }, context: GraphQLContext) {
            const user = requireAuth(context.user);
            const input = revokeSessionSchema.parse({ sessionId: args.sessionId });
            await authService.revokeSession(user.id, input.sessionId);
            return true;
        },
        requestPasswordChangeCode(_parent: unknown, args: { currentPassword: string }, context: GraphQLContext) {
            const user = requireAuth(context.user);
            return accountRecoveryService.requestPasswordChangeCode(user.id, requestPasswordChangeCodeSchema.parse(args).currentPassword, context.req);
        },
        async changePassword(_parent: unknown, args: { input: unknown }, context: GraphQLContext) {
            const user = requireAuth(context.user);
            const input = changePasswordSchema.parse(args.input);
            const proof = await accountRecoveryService.verifyPasswordChangeCode(user.id, input.challengeId, input.code, context.req);
            await authService.changePassword(user.id, input.currentPassword, input.newPassword, context.res, proof);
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
