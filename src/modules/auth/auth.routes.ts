import { Router, type Request, type Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";

import { env, parseFrontendOrigin } from "../../config/env.js";
import { AppError } from "../../common/errors/app.error.js";
import { generateOAuthState, verifyOAuthState } from "../../common/security/token.js";
import { authService } from "./auth.service.js";
import { recordAuthenticationFailure } from "../activity/audit-events.js";

export const authRouter = Router();

const frontendRedirect = (req: Request, res: Response, success: boolean): void => {
    const requestedOrigin = typeof req.query.returnTo === "string" ? parseFrontendOrigin(req.query.returnTo) : undefined;
    let origin = env.CLIENT_URL;
    if (requestedOrigin && env.TRUSTED_FRONTEND_ORIGINS.includes(requestedOrigin)) {
        origin = requestedOrigin;
    }
    res.redirect(`${origin.replace(/\/$/, "")}/oauth/callback?status=${success ? "success" : "failed"}`);
};

authRouter.get("/auth/google", async (req, res, next) => {
    try {
        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REDIRECT_URI) {
            throw new AppError("Google OAuth is not configured", 503, "SERVICE_UNAVAILABLE");
        }
        const state = await generateOAuthState("google");
        const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        url.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
        url.searchParams.set("redirect_uri", env.GOOGLE_REDIRECT_URI);
        url.searchParams.set("response_type", "code");
        url.searchParams.set("scope", "openid email profile");
        url.searchParams.set("state", state);
        url.searchParams.set("prompt", "select_account");
        res.redirect(url.toString());
    } catch (error) {
        next(error);
    }
});

authRouter.get("/auth/google/callback", async (req, res, next) => {
    try {
        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REDIRECT_URI) {
            throw new AppError("Google OAuth is not configured", 503, "SERVICE_UNAVAILABLE");
        }
        const code = typeof req.query.code === "string" ? req.query.code : null;
        const state = typeof req.query.state === "string" ? req.query.state : null;
        if (!code || !state) throw new Error("Missing OAuth callback parameters");
        await verifyOAuthState(state, "google");

        const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                code,
                client_id: env.GOOGLE_CLIENT_ID,
                client_secret: env.GOOGLE_CLIENT_SECRET,
                redirect_uri: env.GOOGLE_REDIRECT_URI,
                grant_type: "authorization_code",
            }),
        });
        if (!tokenResponse.ok) throw new Error("Google token exchange failed");
        const tokenData = await tokenResponse.json() as { id_token?: string };
        if (!tokenData.id_token) throw new Error("Google ID token missing");

        const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
        const { payload } = await jwtVerify(tokenData.id_token, JWKS, {
            issuer: ["https://accounts.google.com", "accounts.google.com"],
            audience: env.GOOGLE_CLIENT_ID,
        });
        if (typeof payload.sub !== "string" || typeof payload.email !== "string") {
            throw new Error("Invalid Google identity");
        }
        const names = typeof payload.name === "string" ? payload.name.trim().split(/\s+/) : [];
        await authService.authenticateOAuth({
            provider: "GOOGLE",
            providerSubject: payload.sub,
            email: payload.email.trim().toLowerCase(),
            firstName: names[0] ?? "Google",
            lastName: names.slice(1).join(" ") || undefined,
            avatarUrl: typeof payload.picture === "string" ? payload.picture : undefined,
            emailVerified: payload.email_verified === true,
        }, req, res);
        frontendRedirect(req, res, true);
    } catch (error) {
        await recordAuthenticationFailure("AUTH_OAUTH_FAILED", {
            provider: "GOOGLE", userAgent: req.get("user-agent"), requestId: typeof req.id === "string" ? req.id : undefined,
        });
        next(error);
    }
});

authRouter.get("/auth/github", async (req, res, next) => {
    try {
        if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.GITHUB_REDIRECT_URI) {
            throw new AppError("GitHub OAuth is not configured", 503, "SERVICE_UNAVAILABLE");
        }
        const state = await generateOAuthState("github");
        const url = new URL("https://github.com/login/oauth/authorize");
        url.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
        url.searchParams.set("redirect_uri", env.GITHUB_REDIRECT_URI);
        url.searchParams.set("scope", "read:user user:email");
        url.searchParams.set("state", state);
        res.redirect(url.toString());
    } catch (error) {
        next(error);
    }
});

authRouter.get("/auth/github/callback", async (req, res, next) => {
    try {
        if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.GITHUB_REDIRECT_URI) {
            throw new AppError("GitHub OAuth is not configured", 503, "SERVICE_UNAVAILABLE");
        }
        const code = typeof req.query.code === "string" ? req.query.code : null;
        const state = typeof req.query.state === "string" ? req.query.state : null;
        if (!code || !state) throw new Error("Missing OAuth callback parameters");
        await verifyOAuthState(state, "github");

        const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
            method: "POST",
            headers: {
                "Accept": "application/json",
                "Content-Type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
                code,
                client_id: env.GITHUB_CLIENT_ID,
                client_secret: env.GITHUB_CLIENT_SECRET,
                redirect_uri: env.GITHUB_REDIRECT_URI,
            }),
        });
        if (!tokenResponse.ok) throw new Error("GitHub token exchange failed");
        const tokenData = await tokenResponse.json() as { access_token?: string };
        if (!tokenData.access_token) throw new Error("GitHub access token missing");

        const headers = {
            Authorization: `Bearer ${tokenData.access_token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        };
        const profileResponse = await fetch("https://api.github.com/user", { headers });
        if (!profileResponse.ok) throw new Error("GitHub profile lookup failed");
        const profile = await profileResponse.json() as {
            id: number;
            name?: string | null;
            login?: string;
            email?: string | null;
            avatar_url?: string;
        };
        let email = profile.email?.trim().toLowerCase() ?? null;
        if (!email) {
            const emailsResponse = await fetch("https://api.github.com/user/emails", { headers });
            if (!emailsResponse.ok) throw new Error("GitHub email lookup failed");
            const emails = await emailsResponse.json() as Array<{
                email: string; verified: boolean; primary: boolean;
            }>;
            email = emails.find((item) => item.primary && item.verified)?.email?.trim().toLowerCase()
                ?? emails.find((item) => item.verified)?.email?.trim().toLowerCase()
                ?? null;
        }
        if (!email) throw new Error("A verified GitHub email is required");
        const names = (profile.name || profile.login || "GitHub").trim().split(/\s+/);
        await authService.authenticateOAuth({
            provider: "GITHUB",
            providerSubject: String(profile.id),
            email,
            firstName: names[0],
            lastName: names.slice(1).join(" ") || undefined,
            avatarUrl: profile.avatar_url,
            emailVerified: true,
        }, req, res);
        frontendRedirect(req, res, true);
    } catch (error) {
        await recordAuthenticationFailure("AUTH_OAUTH_FAILED", {
            provider: "GITHUB", userAgent: req.get("user-agent"), requestId: typeof req.id === "string" ? req.id : undefined,
        });
        next(error);
    }
});
