import { SignJWT, jwtVerify } from "jose";

import { createHash, randomBytes, randomUUID } from "node:crypto";

import { env } from "../../config/env.js";

import { AppError } from "../errors/app.error.js";

// Convert the secret into a Uint8Array
const jwtSecret = new TextEncoder().encode(
    env.JWT_SECRET
);

const JWT_ALGORITHM = "HS256";

export interface AccessTokenVerificationDiagnostic {
    errorName: string;
    errorCode?: string;
    claim?: string;
}

export class AccessTokenVerificationError extends AppError {
    constructor(
        public readonly diagnostic: AccessTokenVerificationDiagnostic
    ) {
        super(
            "Invalid or expired access token.",
            401,
            "UNAUTHENTICATED"
        );

        this.name = "AccessTokenVerificationError";
    }
}

const jwtClaimNames = new Set([
    "aud",
    "exp",
    "iat",
    "iss",
    "jti",
    "nbf",
    "sub",
    "typ",
]);

const getAccessTokenVerificationDiagnostic = (
    error: unknown
): AccessTokenVerificationDiagnostic => {
    const errorName = error instanceof Error
        ? error.name
        : "UnknownError";
    const errorCode = typeof error === "object"
        && error !== null
        && "code" in error
        && typeof error.code === "string"
        && /^ERR_[A-Z0-9_]+$/.test(error.code)
        ? error.code
        : undefined;
    const claim = typeof error === "object"
        && error !== null
        && "claim" in error
        && typeof error.claim === "string"
        && jwtClaimNames.has(error.claim)
        ? error.claim
        : undefined;

    return {
        errorName,
        ...(errorCode && { errorCode }),
        ...(claim && { claim }),
    };
};

// Access token payload
export interface AccessTokenPayload {
    userId: string;
    sessionId: string;
}

// Generate access token
export const generateAccessToken = async (
    payload: AccessTokenPayload
): Promise<string> => {
    return new SignJWT({
        tokenType: "access",
        sessionId: payload.sessionId,
    })
        .setProtectedHeader({
            alg: JWT_ALGORITHM,
            typ: "JWT",
        })
        .setSubject(payload.userId)
        .setIssuer(env.JWT_ISSUER)
        .setAudience(env.JWT_AUDIENCE)
        .setIssuedAt()
        .setJti(randomUUID())
        .setExpirationTime(
            env.JWT_ACCESS_TOKEN_EXPIRES_IN
        )
        .sign(jwtSecret);
};

// Verify access token
export const verifyAccessToken = async (
    token: string
): Promise<AccessTokenPayload> => {
    try {
        const { payload } = await jwtVerify(
            token,
            jwtSecret,
            {
                algorithms: [JWT_ALGORITHM],
                issuer: env.JWT_ISSUER,
                audience: env.JWT_AUDIENCE,
                requiredClaims: [
                    "sub",
                    "iat",
                    "exp",
                    "jti",
                ],
            }
        );

        if (
            typeof payload.sub !== "string" ||
            !payload.sub ||
            payload.tokenType !== "access" ||
            typeof payload.sessionId !== "string" ||
            !payload.sessionId
        ) {
            throw new Error("Invalid token payload");
        }

        return {
            userId: payload.sub,
            sessionId: payload.sessionId,
        };
    } catch (error) {
        throw new AccessTokenVerificationError(
            getAccessTokenVerificationDiagnostic(error)
        );
    }
};

// Generate a secure opaque refresh token
export const generateRefreshToken = (): string => {
    return randomBytes(64).toString("base64url");
};

// Hash refresh token before database storage
export const hashRefreshToken = (
    token: string
): string => {
    return createHash("sha256")
        .update(token)
        .digest("hex");
};

// Calculate refresh token expiration
export const getRefreshTokenExpiry = (): Date => {
    const duration =
        env.REFRESH_TOKEN_EXPIRES_IN_DAYS *
        24 *
        60 *
        60 *
        1000;

    return new Date(Date.now() + duration);
};

export const generateOAuthState = async (provider: "google" | "github"): Promise<string> => {
    return new SignJWT({
        purpose: "oauth-state",
        provider,
        nonce: randomUUID(),
    })
        .setProtectedHeader({ alg: JWT_ALGORITHM, typ: "JWT" })
        .setIssuer(env.JWT_ISSUER)
        .setAudience(env.JWT_AUDIENCE)
        .setIssuedAt()
        .setExpirationTime("10m")
        .sign(jwtSecret);
};

export const verifyOAuthState = async (
    state: string,
    provider: "google" | "github"
): Promise<void> => {
    const { payload } = await jwtVerify(state, jwtSecret, {
        algorithms: [JWT_ALGORITHM],
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
        requiredClaims: ["iat", "exp"],
    });
    if (
        payload.purpose !== "oauth-state" ||
        payload.provider !== provider ||
        typeof payload.nonce !== "string"
    ) {
        throw new Error("Invalid OAuth state");
    }
};