import express, { type CookieOptions, type Request, type Response } from "express";
import { z } from "zod";
import { AppError } from "../../common/errors/app.error.js";
import { logger } from "../../config/logger.js";
import type { createCognitoClient } from "./cognito-client.js";
import { cognitoSubject } from "./cognito-access-token.js";
import { cognitoPassword as password } from "./cognito-password.js";
import type { createCognitoRateLimiter } from "./cognito-rate-limit.js";
import type { createCognitoSessionService } from "./cognito-session.js";
import { socialCookieMaxAge, socialProvider, type createCognitoSocialAuth } from "./cognito-social.js";

const email = z.email({ error: "Enter a valid email address." }).max(254, "Use no more than 254 characters.").transform(value => value.toLowerCase());
const code = z.string({ error: "Enter the six-digit code." }).regex(/^[0-9]{6}$/, "Enter the six-digit code.");
const currentPassword = z.string({ error: "Enter your password." }).min(1, "Enter your password.").max(256, "Use no more than 256 characters.");
const refreshCookie = "__Host-zep-refresh";
const mfaCookie = "__Host-zep-mfa";
const socialCookie = "__Host-zep-oauth";
const browserCookies: CookieOptions = { httpOnly: true, secure: true, sameSite: "none", path: "/" };
const emailBody = z.object({ email }).strict();

function cookie(req: Request, name: string) {
    const value = req.get("cookie")?.split(";").map(entry => entry.trim()).find(entry => entry.startsWith(`${name}=`));
    if (!value || value.length > 6000) return undefined;
    try { return decodeURIComponent(value.slice(name.length + 1)); } catch { return undefined; }
}

function readBody<T>(schema: z.ZodType<T>, req: Request) {
    const result = schema.safeParse(req.body);
    if (!result.success) {
        const fields = result.error.issues.flatMap(issue => typeof issue.path[0] === "string" ?
            [{ field: issue.path[0], message: issue.message }] : []);
        throw new AppError("Check the submitted fields.", 400, "BAD_USER_INPUT", fields);
    }
    return result.data;
}

function bearer(req: Request) {
    const value = /^Bearer ([^\s]+)$/i.exec(req.get("authorization") ?? "")?.[1];
    if (!value) throw new AppError("Sign in to continue.", 401, "UNAUTHENTICATED");
    return value;
}

function requireRefreshToken(req: Request) {
    const refreshToken = cookie(req, refreshCookie);
    if (!refreshToken) throw new AppError("Sign in to continue.", 401, "UNAUTHENTICATED");
    return refreshToken;
}

function publicProfile(user: { id: string; email: string; firstName: string; lastName: string | null; avatarUrl: string | null; role: string; status: string }) {
    const { id, email, firstName, lastName, avatarUrl, role, status } = user;
    return { id, email, firstName, lastName, avatarUrl, role, status };
}

export function createCognitoAuthRouter(options: {
    cognito: ReturnType<typeof createCognitoClient>;
    sessions: ReturnType<typeof createCognitoSessionService>;
    social?: ReturnType<typeof createCognitoSocialAuth>;
    provisionConfirmedSignup: (email: string) => Promise<void>;
    limit: ReturnType<typeof createCognitoRateLimiter>;
    trustedOrigins: readonly string[];
    sourceIp: (req: Request) => string;
}) {
    const router = express.Router();
    const { cognito, sessions, limit } = options;
    const origins = new Set(options.trustedOrigins);
    const limitFor = (req: Request, action: Parameters<typeof limit>[0], account: string) =>
        limit(action, options.sourceIp(req), account);
    router.use((req, res, next) => {
        res.set("Cache-Control", "private, no-store");
        if (req.method === "POST" &&
            (!origins.has(req.get("origin") ?? "") || !req.is("application/json"))) {
            next(new AppError("This origin cannot submit authentication requests.", 403, "FORBIDDEN"));
            return;
        }
        next();
    });
    router.use(express.json({ limit: "12kb" }));

    async function finish(res: Response, accessToken: string | undefined, refreshToken: string | undefined,
        social?: Parameters<typeof sessions.open>[2]) {
        if (!accessToken || !refreshToken) throw new AppError("Unable to start the session.", 401, "UNAUTHENTICATED");
        const session = await (social ? sessions.open(accessToken, refreshToken, social) : sessions.open(accessToken, refreshToken));
        res.cookie(refreshCookie, refreshToken, { ...browserCookies, expires: session.expires });
        res.clearCookie(mfaCookie, browserCookies);
        res.json({ accessToken, user: publicProfile(session.user), ...(social ? { linked: Boolean(social.link) } : {}) });
    }

    const social = options.social;
    router.get("/social/providers", (req, res) => {
        res.json({ providers: social?.providers(req.get("origin")) ?? [] });
    });
    router.post("/social/start", async (req, res) => {
        if (!social) throw new AppError("Social sign-in is unavailable.", 503, "SERVICE_UNAVAILABLE");
        social.requireOrigin(req.get("origin"));
        const input = readBody(z.object({ provider: socialProvider, link: z.boolean().optional() }).strict(), req);
        await limitFor(req, "social_start", options.sourceIp(req));
        const proof = input.link ? await sessions.authorizeLink(bearer(req)) : undefined;
        await sessions.requireSocialSchema();
        const result = await social.start(input.provider, proof);
        res.cookie(socialCookie, result.cookie, { ...browserCookies, maxAge: socialCookieMaxAge });
        res.json({ authorizationUrl: result.authorizationUrl });
    });
    router.post("/social/finish", async (req, res) => {
        if (!social) throw new AppError("Social sign-in is unavailable.", 503, "SERVICE_UNAVAILABLE");
        social.requireOrigin(req.get("origin"));
        const input = readBody(z.object({
            state: z.string().regex(/^[A-Za-z0-9_-]{43}$/), code: z.string().min(1).max(2048).optional(),
        }).strict(), req);
        const pending = cookie(req, socialCookie);
        await limitFor(req, "social_finish", options.sourceIp(req));
        await sessions.requireSocialSchema();
        const result = await social.finish(pending, input.state, input.code, () => {
            res.clearCookie(socialCookie, browserCookies);
        });
        await finish(res, result.accessToken, result.refreshToken, result);
    });

    router.post("/signup", async (req, res) => {
        const input = readBody(z.object({
            email, password, firstName: z.string({ error: "Enter your first name." }).trim().min(1, "Enter your first name.").max(100, "Use no more than 100 characters."),
            lastName: z.string({ error: "Enter your last name." }).trim().min(1, "Enter your last name.").max(100, "Use no more than 100 characters."),
        }).strict(), req);
        await limitFor(req, "signup", input.email);
        await cognito.signup(input.email, input.password, { givenName: input.firstName, familyName: input.lastName });
        res.status(202).json({ verificationRequired: true });
    });
    router.post("/confirm-signup", async (req, res) => {
        const input = readBody(emailBody.extend({ code }), req);
        await limitFor(req, "confirm", input.email);
        await cognito.confirmSignup(input.email, input.code);
        try {
            await options.provisionConfirmedSignup(input.email);
        } catch (error) {
            if (error instanceof AppError && error.code === "CONFLICT") throw error;
            logger.error({
                requestId: req.id,
                errorName: error instanceof Error ? error.name : "UnknownError",
                errorCode: typeof error === "object" && error && "code" in error ? error.code : undefined,
            }, "Cognito confirmed signup but application provisioning failed");
            throw new AppError("Email verified. Sign in to finish setting up your account.", 503, "AUTH_PROFILE_PENDING");
        }
        res.status(204).end();
    });
    router.post("/resend-confirmation", async (req, res) => {
        const input = readBody(emailBody, req);
        await limitFor(req, "resend", input.email);
        await cognito.resendConfirmation(input.email);
        res.status(202).end();
    });
    router.post("/login", async (req, res) => {
        const input = readBody(emailBody.extend({ password: currentPassword }), req);
        await limitFor(req, "login", input.email);
        const result = await cognito.login(input.email, input.password);
        if (result.ChallengeName === "SOFTWARE_TOKEN_MFA" && result.Session) {
            const username = result.ChallengeParameters?.USER_ID_FOR_SRP ?? result.ChallengeParameters?.USERNAME ?? input.email;
            res.cookie(mfaCookie, JSON.stringify({ username, session: result.Session }), { ...browserCookies, maxAge: 180_000 });
            res.status(202).json({ challenge: "SOFTWARE_TOKEN_MFA" });
            return;
        }
        await finish(res, result.AuthenticationResult?.AccessToken, result.AuthenticationResult?.RefreshToken);
    });
    router.post("/respond-to-challenge", async (req, res) => {
        const input = readBody(z.object({ code }).strict(), req);
        const schema = z.object({ username: z.string().min(1).max(256), session: z.string().min(1).max(5000) }).strict();
        let challenge: z.infer<typeof schema>;
        try { challenge = schema.parse(JSON.parse(cookie(req, mfaCookie) ?? "")); }
        catch { throw new AppError("Your sign-in challenge expired. Log in again.", 401, "AUTH_CHALLENGE_EXPIRED"); }
        await limitFor(req, "totp", challenge.username);
        const result = await cognito.respondToTotp(challenge.username, challenge.session, input.code);
        await finish(res, result.AuthenticationResult?.AccessToken, result.AuthenticationResult?.RefreshToken);
    });
    router.post("/refresh", async (req, res) => {
        const token = requireRefreshToken(req);
        await limitFor(req, "refresh", token);
        const session = await sessions.refresh(token);
        res.cookie(refreshCookie, session.refreshToken, { ...browserCookies, expires: session.expires });
        res.json({ accessToken: session.accessToken, user: publicProfile(session.user) });
    });
    router.post("/logout", async (req, res) => {
        const token = cookie(req, refreshCookie);
        const access = /^Bearer ([^\s]+)$/i.exec(req.get("authorization") ?? "")?.[1];
        if (token) await sessions.logout(token, access);
        res.clearCookie(refreshCookie, browserCookies).clearCookie(mfaCookie, browserCookies).clearCookie(socialCookie, browserCookies);
        res.status(204).end();
    });
    router.post("/forgot-password", async (req, res) => {
        const input = readBody(emailBody, req);
        await limitFor(req, "forgot", input.email);
        await cognito.forgotPassword(input.email);
        res.status(202).end();
    });
    router.post("/reset-password", async (req, res) => {
        const input = readBody(emailBody.extend({ code, password }), req);
        await limitFor(req, "reset", input.email);
        await cognito.resetPassword(input.email, input.code, input.password);
        res.status(204).end();
    });
    router.post("/change-password", async (req, res) => {
        const input = readBody(z.object({ currentPassword, password }).strict(), req);
        const accessToken = bearer(req);
        const user = await sessions.authenticate(accessToken);
        await limitFor(req, "change", user.id);
        await cognito.changePassword(accessToken, input.currentPassword, input.password);
        res.status(204).end();
    });
    router.get("/me", async (req, res) => {
        res.json({ user: publicProfile(await sessions.authenticate(bearer(req))) });
    });
    router.get("/sessions", async (req, res) => {
        const user = await sessions.authenticate(bearer(req));
        res.json({ sessions: await sessions.listSessions(user.id, user.sessionId) });
    });
    router.get("/identities", async (req, res) => {
        const user = await sessions.authenticate(bearer(req));
        const identities = await sessions.listIdentities(user.id);
        res.json({ identities: identities.map(identity => ({
            id: identity.id, provider: identity.provider, signInMethod: identity.signInMethod ?? "Password",
            createdAt: identity.created_at,
        })) });
    });
    router.post("/revoke-session", async (req, res) => {
        const user = await sessions.authenticate(bearer(req));
        const input = readBody(z.object({ sessionId: z.string().regex(cognitoSubject) }).strict(), req);
        await sessions.revokeSession(user.id, input.sessionId);
        if (input.sessionId === user.sessionId) res.clearCookie(refreshCookie, browserCookies);
        res.status(204).end();
    });
    return router;
}
