import { createRemoteJWKSet, jwtVerify } from "jose";
import type { JWTVerifyGetKey } from "jose";
import { AppError } from "../../common/errors/app.error.js";

export interface CognitoAccessIdentity {
    issuer: string;
    subject: string;
    username: string;
    sessionFamily: string;
    authenticatedAt?: number;
}

interface CognitoAccessTokenOptions {
    userPoolId: string;
    clientId: string;
    requiredScopes?: readonly string[];
}

export const cognitoSubject = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const poolRegionPattern = /^([a-z]{2}(?:-[a-z0-9]+)+-\d)_[A-Za-z0-9]+$/;

export function cognitoIssuer(userPoolId: string): string {
    const region = poolRegionPattern.exec(userPoolId)?.[1];
    if (!region) throw new Error("Invalid Cognito user pool configuration.");
    return `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
}

export const createCognitoAccessTokenVerifier = (
    options: CognitoAccessTokenOptions,
    keyResolver?: JWTVerifyGetKey,
) => {
    const issuer = cognitoIssuer(options.userPoolId);
    if (!/^[A-Za-z0-9]{1,128}$/.test(options.clientId)) {
        throw new Error("Invalid Cognito app client configuration.");
    }
    const keys = keyResolver ?? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), {
        timeoutDuration: 3_000,
        cooldownDuration: 10_000,
        cacheMaxAge: 600_000,
    });

    return async (token: string): Promise<CognitoAccessIdentity> => {
        try {
            const { payload, protectedHeader } = await jwtVerify(token, keys, {
                issuer,
                algorithms: ["RS256"],
                requiredClaims: ["sub", "iat", "exp", "token_use", "client_id", "username", "origin_jti"],
                maxTokenAge: "15 minutes",
                clockTolerance: 5,
            });
            const scopes = new Set(typeof payload.scope === "string" ? payload.scope.split(/\s+/) : []);
            const hasRequiredScopes = (options.requiredScopes ?? []).every(scope => scopes.has(scope));
            if (!protectedHeader.kid ||
                payload.token_use !== "access" || payload.client_id !== options.clientId ||
                typeof payload.sub !== "string" || !cognitoSubject.test(payload.sub) ||
                typeof payload.username !== "string" || !payload.username ||
                typeof payload.origin_jti !== "string" || !cognitoSubject.test(payload.origin_jti) ||
                !hasRequiredScopes) {
                throw new Error("Unexpected Cognito access token claims.");
            }
            return {
                issuer,
                subject: payload.sub,
                username: payload.username,
                sessionFamily: payload.origin_jti,
                ...(typeof payload.auth_time === "number" && Number.isSafeInteger(payload.auth_time)
                    ? { authenticatedAt: payload.auth_time } : {}),
            };
        } catch {
            throw new AppError("Invalid or expired access token.", 401, "UNAUTHENTICATED");
        }
    };
};
