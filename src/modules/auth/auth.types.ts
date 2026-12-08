import type { EmailDeliveryStatus } from "../../infrastructure/email/email.types.js";

export interface RegisterInput {
    firstName: string;
    lastName?: string;
    email: string;
    password: string;
}

export interface LoginInput {
    email: string;
    password: string;
}

export interface AuthUser {
    id: string;
    firstName: string;
    lastName: string | null;
    email: string;
    avatarUrl: string | null;
    role: "USER" | "ADMIN" | "SUPER_ADMIN";
    status: "ACTIVE" | "SUSPENDED" | "DEACTIVATED";
    emailVerified: boolean;
}

export interface AuthPayload {
    accessToken: string;
    user: AuthUser;
    emailDeliveryStatus: EmailDeliveryStatus;
}

export interface AuthChallengePayload {
    challengeId: string;
    emailDeliveryStatus: EmailDeliveryStatus;
}

export type PasswordSignInResult = { session: AuthPayload } | { challenge: AuthChallengePayload };

export interface AuthSessionInfo {
    id: string;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: Date;
    expiresAt: Date;
}

export interface AuthIdentityInfo {
    id: string;
    provider: string;
    createdAt: Date;
}
