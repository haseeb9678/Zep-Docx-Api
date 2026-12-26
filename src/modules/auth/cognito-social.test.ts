import { createHash } from "node:crypto";
import { generateKeyPair, SignJWT } from "jose";
import { describe, expect, it, vi } from "vitest";
import { createCognitoSocialAuth } from "./cognito-social.js";

const config = {
    domain: "https://login.example.test",
    redirectUri: "http://localhost:4200/auth/callback",
    providerList: "Google,Facebook",
    clientId: "fixture",
    clientSecret: "fixture-cognito-client-secret",
    issuer: "https://issuer.example.test",
    trustedOrigins: ["http://localhost:4200"],
    development: true,
};
const subject = "22222222-2222-4222-8222-222222222222";
const sessionFamily = "33333333-3333-4333-8333-333333333333";
const keys = await generateKeyPair("RS256");
async function fixture(provider: "Google" | "Facebook" = "Google") {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const oauth = createCognitoSocialAuth(config, { fetch, keys: async () => keys.publicKey })!;
    const start = await oauth.start(provider, { userId: subject, sessionId: subject });
    const params = new URL(start.authorizationUrl).searchParams;
    const state = params.get("state")!;
    const token = async (changes = {}, expiration: number | string = "5m") => new SignJWT({
        token_use: "id", origin_jti: sessionFamily, nonce: params.get("nonce"), email: "FiXture@example.test", email_verified: true,
        identities: [{ providerName: provider, userId: "provider-user-id" }], ...changes,
    }).setProtectedHeader({ alg: "RS256" }).setIssuer(config.issuer).setAudience(config.clientId)
        .setSubject(subject).setIssuedAt().setExpirationTime(expiration).sign(keys.privateKey);
    const reply = async (changes?: object, expiration?: number) => fetch.mockResolvedValueOnce(Response.json({
        id_token: await token(changes, expiration), access_token: "fixture-access", refresh_token: "fixture-refresh",
    }));
    return { oauth, fetch, reply, cookie: start.cookie, params, state };
}

describe("Cognito OAuth boundary", () => {
    it("enforces exact trusted callbacks and HTTPS outside loopback development", () => {
        expect(createCognitoSocialAuth({ ...config, domain: undefined, redirectUri: undefined, providerList: undefined }))
            .toBeUndefined();
        expect(() => createCognitoSocialAuth({ ...config, development: false })).toThrow();
        expect(() => createCognitoSocialAuth({ ...config, redirectUri: config.redirectUri + "?x=1" })).toThrow();
        expect(() => createCognitoSocialAuth({ ...config, domain: "https://user@login.example.test" })).toThrow();
    });

    it.each(["Google", "Facebook"] as const)("uses code and S256 PKCE for %s and validates the provider and link state", async provider => {
        const { oauth, fetch, reply, cookie, params, state } = await fixture(provider);
        await reply();
        expect(params.get("redirect_uri")).toBe(config.redirectUri);
        expect(params.get("identity_provider")).toBe(provider);
        expect(params.get("response_type")).toBe("code");
        expect(params.get("code_challenge_method")).toBe("S256");
        expect(params.has("client_secret")).toBe(false);
        await expect(oauth.finish(cookie, state, "fixture-code")).resolves.toMatchObject({
            subject, sessionFamily, provider, email: "fixture@example.test", link: { userId: subject, sessionId: subject },
        });
        const [url, request] = fetch.mock.calls[0];
        expect(String(url)).toBe(config.domain + "/oauth2/token");
        expect(request?.redirect).toBe("error");
        const verifier = (request?.body as URLSearchParams).get("code_verifier")!;
        expect(createHash("sha256").update(verifier).digest("base64url")).toBe(params.get("code_challenge"));
    });

    it("rejects a wrong state, a modified cookie or a provider cancellation before exchanging code", async () => {
        const { oauth, fetch, cookie, state } = await fixture();
        const consume = vi.fn();
        await expect(oauth.finish(cookie, "other-state", "fixture-code", consume)).rejects.toMatchObject({ statusCode: 401 });
        await expect(oauth.finish(cookie + ".invalid", state, "fixture-code", consume)).rejects.toMatchObject({ statusCode: 401 });
        expect(consume).not.toHaveBeenCalled();
        await expect(oauth.finish(cookie, state, undefined, consume)).rejects.toMatchObject({ statusCode: 401 });
        expect(consume).toHaveBeenCalledOnce();
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([
        { email_verified: false }, { email: undefined }, { email_verified: undefined },
        { nonce: "wrong-nonce" }, { identities: [{ providerName: "Google", userId: "different-provider" }] },
        { token_use: "access" },
        { origin_jti: undefined },
        { identities: [{ providerName: "Google", userId: "one" }, { providerName: "Facebook", userId: "two" }] },
    ])("rejects unexpected signed provider claims %j", async changes => {
        const { oauth, reply, cookie, state } = await fixture("Facebook");
        await reply(changes);
        await expect(oauth.finish(cookie, state, "fixture-code")).rejects.toMatchObject({ statusCode: 401 });
    });

    it("rejects expired claims and an already-spent or invalid authorization code", async () => {
        const { oauth, fetch, reply, cookie, state } = await fixture();
        await reply({}, Math.floor(Date.now() / 1_000) - 10);
        fetch.mockResolvedValueOnce(Response.json({ error: "invalid_grant" }, { status: 400 }));
        for (const code of ["expired-token", "spent-code"]) {
            await expect(oauth.finish(cookie, state, code)).rejects.toMatchObject({ statusCode: 401 });
        }
    });
});
