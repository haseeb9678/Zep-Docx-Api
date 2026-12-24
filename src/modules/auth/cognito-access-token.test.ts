import { beforeAll, describe, expect, it } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { JWTPayload } from "jose";
import { createCognitoAccessTokenVerifier } from "./cognito-access-token.js";

const userPoolId = "us-east-1_fixture";
const issuer = `https://cognito-idp.us-east-1.amazonaws.com/${userPoolId}`;
const clientId = "appfixture";
const subject = "6a446aee-a12e-4052-8930-8e1df451a0a4";
const family = "62d4e968-4c17-4626-95b2-36cee4051a39";
const makeKeys = () => generateKeyPair("RS256");
let keyA: Awaited<ReturnType<typeof makeKeys>>;
let keyB: Awaited<ReturnType<typeof makeKeys>>;
let verify: ReturnType<typeof createCognitoAccessTokenVerifier>;

beforeAll(async () => {
    [keyA, keyB] = await Promise.all([makeKeys(), makeKeys()]);
    const keys = await Promise.all([exportJWK(keyA.publicKey), exportJWK(keyB.publicKey)]);
    verify = createCognitoAccessTokenVerifier(
        { userPoolId, clientId, requiredScopes: ["aws.cognito.signin.user.admin"] },
        createLocalJWKSet({ keys: keys.map((key, index) => ({ ...key, kid: String(index) })) }),
    );
});

async function sign(claims: JWTPayload = {}, kid = "0", key = keyA.privateKey) {
    const now = Math.floor(Date.now() / 1_000);
    return new SignJWT({
        iss: issuer, sub: subject, username: "cognito-username", client_id: clientId, origin_jti: family,
        token_use: "access", scope: "aws.cognito.signin.user.admin", iat: now, exp: now + 900,
        ...claims,
    }).setProtectedHeader({ alg: "RS256", kid }).sign(key);
}

describe("Cognito access token verifier", () => {
    it("accepts a valid scoped token and returns only the external identity", async () => {
        expect(await verify(await sign({ role: "SUPER_ADMIN" }))).toEqual({
            issuer, subject, username: "cognito-username", sessionFamily: family,
        });
    });

    it("accepts a valid token signed by the next published key", async () => {
        expect((await verify(await sign({}, "1", keyB.privateKey))).subject).toBe(subject);
    });

    it.each([
        { iss: "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_other" },
        { client_id: "different" }, { token_use: "id" }, { exp: 1 }, { nbf: 4_000_000_000 },
        { scope: "unrelated" }, { origin_jti: "missing-family" },
    ])("rejects an incompatible claim set (%j)", async claims => {
        await expect(verify(await sign(claims))).rejects.toMatchObject({ statusCode: 401 });
    });

    it("rejects a signature that does not match the advertised key", async () => {
        await expect(verify(await sign({}, "0", keyB.privateKey))).rejects.toMatchObject({ statusCode: 401 });
    });

    it("fails closed on an unknown key or JWKS retrieval failure", async () => {
        await expect(verify(await sign({}, "missing"))).rejects.toMatchObject({ statusCode: 401 });
        const offline = createCognitoAccessTokenVerifier({ userPoolId, clientId }, async () => {
            throw new Error("Synthetic JWKS service failure");
        });
        await expect(offline(await sign())).rejects.toMatchObject({
            message: "Invalid or expired access token.", statusCode: 401,
        });
    });
});
