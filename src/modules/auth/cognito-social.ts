import { createHash, createHmac, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import { AppError } from "../../common/errors/app.error.js";
import { measureRequestPhase } from "../../common/observability/request-performance.js";
import { allowsFrontendProtocol } from "../../config/frontend-url.js";
import { cognitoSubject } from "./cognito-access-token.js";

export const socialProvider = z.enum(["Google", "Facebook"]);
const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const email = z.email().max(254).transform(value => value.toLowerCase());
const transaction = z.object({
    provider: socialProvider, state: opaque, nonce: opaque, verifier: opaque,
    link: z.object({ userId: z.string().regex(cognitoSubject), sessionId: z.string().regex(cognitoSubject) }).optional(),
});
const tokens = z.object({
    access_token: z.string().min(1).max(16384),
    id_token: z.string().min(1).max(16384),
    refresh_token: z.string().min(1).max(5500),
});
const claims = z.object({
    sub: z.string().regex(cognitoSubject),
    origin_jti: z.string().regex(cognitoSubject),
    token_use: z.literal("id"),
    nonce: opaque,
    email,
    email_verified: z.literal(true),
    identities: z.tuple([z.object({ providerName: socialProvider, userId: z.string().min(1) })]),
});
export const socialCookieMaxAge = 5 * 60_000;
const invalid = () => new AppError("This social sign-in expired or could not be verified. Start again.", 401, "UNAUTHENTICATED");
const unavailable = () => new AppError("Social sign-in is temporarily unavailable.", 503, "SERVICE_UNAVAILABLE");

export function createCognitoSocialAuth(options: {
    domain?: string;
    redirectUri?: string;
    providerList?: string;
    clientId: string;
    clientSecret: string;
    issuer: string;
    trustedOrigins: readonly string[];
    development: boolean;
}, dependencies?: { fetch?: typeof fetch; keys?: JWTVerifyGetKey }) {
    const { domain, redirectUri, providerList, clientId, clientSecret, issuer } = options;
    if (!domain && !redirectUri && !providerList) return undefined;
    const host = URL.parse(domain ?? "");
    const callback = URL.parse(redirectUri ?? "");
    const providers = new Set(z.array(socialProvider).min(1).parse(providerList?.split(",").map(value => value.trim())));
    if (!host || host.protocol !== "https:" || (domain !== host.origin && domain !== host.origin + "/") ||
        !callback || redirectUri !== callback.origin + "/auth/callback" ||
        !allowsFrontendProtocol(callback, options.development ? "development" : "production") ||
        !options.trustedOrigins.includes(callback.origin)) {
        throw new Error("Cognito OAuth requires an HTTPS domain and an exact trusted /auth/callback URI.");
    }
    const origin = callback.origin;
    const secret = createHmac("sha256", clientSecret).update("zep-docx:cognito-oauth-cookie:v1").digest();
    const getKeys = dependencies?.keys ?? createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"), {
        timeoutDuration: 3_000, cooldownDuration: 10_000,
    });
    const request = dependencies?.fetch ?? fetch;
    const random = () => randomBytes(32).toString("base64url");

    return {
        providers: (requestOrigin: string | undefined) => !requestOrigin || requestOrigin === origin ? [...providers] : [],
        requireOrigin(requestOrigin: string | undefined) {
            if (requestOrigin !== origin) throw new AppError("This origin cannot use social sign-in.", 403, "FORBIDDEN");
        },
        async start(provider: z.infer<typeof socialProvider>, link?: z.infer<typeof transaction>["link"]) {
            if (!providers.has(provider)) throw unavailable();
            const state = random();
            const nonce = random();
            const verifier = random();
            const cookie = await new SignJWT({ provider, state, nonce, verifier, link })
                .setProtectedHeader({ alg: "HS256" }).setAudience("zep-docx:oauth").setExpirationTime("5m").sign(secret);
            const authorize = new URL("/oauth2/authorize", host);
            authorize.search = new URLSearchParams({
                client_id: clientId, response_type: "code", redirect_uri: callback.href, identity_provider: provider,
                state, nonce, code_challenge: createHash("sha256").update(verifier).digest("base64url"),
                code_challenge_method: "S256", scope: "openid email profile aws.cognito.signin.user.admin", prompt: "login",
            }).toString();
            return { cookie, authorizationUrl: authorize.href };
        },
        async finish(cookie: string | undefined, state: string, code?: string, consume?: () => void) {
            let pending: z.infer<typeof transaction>;
            try {
                const { payload } = await jwtVerify(cookie ?? "", secret, {
                    algorithms: ["HS256"], audience: "zep-docx:oauth", requiredClaims: ["exp"],
                });
                pending = transaction.parse(payload);
            } catch { throw invalid(); }
            if (state !== pending.state) throw invalid();
            consume?.();
            if (!code || !providers.has(pending.provider)) throw invalid();

            let exchanged: z.infer<typeof tokens>;
            try {
                const response = await measureRequestPhase("cognito", () => request(new URL("/oauth2/token", host), {
                    method: "POST", redirect: "error", signal: AbortSignal.timeout(4_000),
                    headers: {
                        authorization: "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64"),
                        "content-type": "application/x-www-form-urlencoded",
                    },
                    body: new URLSearchParams({
                        grant_type: "authorization_code", code, redirect_uri: callback.href, code_verifier: pending.verifier,
                    }),
                }));
                if (!response.ok) throw response.status === 400 ? invalid() : unavailable();
                exchanged = tokens.parse(await response.json());
            } catch (error) { throw error instanceof AppError ? error : unavailable(); }

            let profile: z.infer<typeof claims>;
            try {
                const { payload } = await measureRequestPhase("jwt", () => jwtVerify(exchanged.id_token, getKeys, {
                    algorithms: ["RS256"], issuer, audience: clientId, requiredClaims: ["exp", "iat"], maxTokenAge: "5 minutes",
                }));
                profile = claims.parse(payload);
            } catch { throw invalid(); }
            if (profile.nonce !== pending.nonce || profile.identities[0].providerName !== pending.provider) {
                throw invalid();
            }
            return { accessToken: exchanged.access_token, refreshToken: exchanged.refresh_token,
                subject: profile.sub, sessionFamily: profile.origin_jti, email: profile.email,
                provider: pending.provider, link: pending.link };
        },
    };
}
