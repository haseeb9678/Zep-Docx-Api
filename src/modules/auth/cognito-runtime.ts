import { getCurrentInvoke } from "@codegenie/serverless-express";
import { isIP } from "node:net";
import { cognitoEnvSchema, env } from "../../config/env.js";
import { prisma } from "../../infrastructure/database/prisma.js";
import { cognitoIssuer, createCognitoAccessTokenVerifier } from "./cognito-access-token.js";
import { provisionCognitoAccount } from "./cognito-account.js";
import { createCognitoAuthRouter } from "./cognito-auth-router.js";
import { createCognitoClient } from "./cognito-client.js";
import { createCognitoRateLimiter } from "./cognito-rate-limit.js";
import { createCognitoSessionService } from "./cognito-session.js";
import { createCognitoSocialAuth } from "./cognito-social.js";
import { measureRequestPhase } from "../../common/observability/request-performance.js";

function initializeCognitoRuntime() {
    const cognitoConfig = cognitoEnvSchema.parse(env);
    const userPoolId = cognitoConfig.COGNITO_USER_POOL_ID;
    const clientId = cognitoConfig.COGNITO_CLIENT_ID;
    const region = userPoolId.split("_")[0];
    const issuer = cognitoIssuer(userPoolId);
    const cognito = createCognitoClient({ region, clientId, clientSecret: cognitoConfig.COGNITO_CLIENT_SECRET });
    const verify = createCognitoAccessTokenVerifier({
        userPoolId, clientId, requiredScopes: ["aws.cognito.signin.user.admin"],
    });
    const sessions = createCognitoSessionService(prisma, cognito, verify);
    const router = createCognitoAuthRouter({
        cognito,
        sessions,
        social: createCognitoSocialAuth({
            domain: cognitoConfig.COGNITO_OAUTH_DOMAIN,
            redirectUri: cognitoConfig.COGNITO_OAUTH_REDIRECT_URI,
            providerList: cognitoConfig.COGNITO_OAUTH_PROVIDERS,
            issuer, clientId, clientSecret: cognitoConfig.COGNITO_CLIENT_SECRET,
            trustedOrigins: env.CORS_ALLOWED_ORIGINS,
            development: env.NODE_ENV === "development",
        }),
        async provisionConfirmedSignup(email) {
            const profile = await cognito.getConfirmedSignupProfile(userPoolId, email);
            await measureRequestPhase("identity", () => provisionCognitoAccount(prisma, { issuer, subject: profile.sub }, profile));
        },
        limit: createCognitoRateLimiter(prisma, cognitoConfig.COGNITO_RATE_LIMIT_KEY),
        trustedOrigins: env.CORS_ALLOWED_ORIGINS,
        sourceIp: request => {
            if (process.env.AWS_LAMBDA_FUNCTION_NAME) {
                const event = getCurrentInvoke().event as { requestContext?: { identity?: { sourceIp?: string } } } | undefined;
                const ip = event?.requestContext?.identity?.sourceIp;
                return ip && isIP(ip) ? ip : "unknown";
            }
            return request.ip ?? "unknown";
        },
    });
    return { router, sessions };
}

export const cognitoRuntime = initializeCognitoRuntime();
