import { describe, expect, it, vi } from "vitest";
import type { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { createCognitoClient } from "./cognito-client.js";

const options = { region: "us-east-1", clientId: "fixtureclient", clientSecret: "fixture-secret-for-tests-only" };
function fixture() {
    const send = vi.fn();
    return { send, adapter: createCognitoClient(options, { send } as unknown as CognitoIdentityProviderClient) };
}
const err = (name: string) => Object.assign(new Error("Synthetic SDK details"), { name });

describe("Cognito SDK boundary", () => {
    it.each([
        ["Invalid email address format.", "email"],
        ["Attributes did not conform to the schema: family_name is required", "lastName"],
        ["Attributes did not conform to the schema: given_name: String attributes must have a length", "firstName"],
        ["Attributes did not conform to the schema: family_name: The attribute is required", "lastName"],
        ["Value at 'password' failed to satisfy constraint", "password"],
    ])("returns safe signup field details for %s", async (message, field) => {
        const { send, adapter } = fixture();
        send.mockRejectedValueOnce(Object.assign(new Error(message + " private-provider-detail"), { name: "InvalidParameterException" }));
        const failure = await adapter.signup("new@example.test", "FixturePassword!1", { givenName: "Fixture" }).catch(error => error);
        expect(failure).toMatchObject({ statusCode: 400, code: "BAD_USER_INPUT", details: [expect.objectContaining({ field })] });
        expect(JSON.stringify(failure)).not.toContain("private-provider-detail");
    });

    it("does not invent a field or expose configuration for an unknown signup parameter error", async () => {
        const { send, adapter } = fixture();
        send.mockRejectedValueOnce(Object.assign(new Error("Internal pool configuration private-provider-detail"), { name: "InvalidParameterException" }));
        const failure = await adapter.signup("new@example.test", "FixturePassword!1", { givenName: "Fixture" }).catch(error => error);
        expect(failure).toMatchObject({ statusCode: 400, code: "BAD_USER_INPUT" });
        expect(failure.details).toBeUndefined();
        expect(failure.message).not.toContain("private-provider-detail");
    });

    it("loads the verified, enabled signup profile from the configured pool", async () => {
        const { send, adapter } = fixture();
        const email = "new@example.test";
        const reply = {
            Enabled: true,
            UserStatus: "CONFIRMED",
            UserAttributes: [
                { Name: "email", Value: email }, { Name: "sub", Value: "fixture-subject" },
                { Name: "email_verified", Value: "true" },
            ],
        };
        send.mockResolvedValueOnce(reply)
            .mockResolvedValueOnce({ ...reply, Enabled: false })
            .mockResolvedValueOnce({ ...reply, UserStatus: "UNCONFIRMED" });
        await expect(adapter.getConfirmedSignupProfile("us-east-1_Fixture", email)).resolves.toMatchObject({
            email, sub: "fixture-subject", email_verified: "true",
        });
        expect(send.mock.calls[0][0].constructor.name).toBe("AdminGetUserCommand");
        expect(send.mock.calls[0][0].input).toEqual({ UserPoolId: "us-east-1_Fixture", Username: email });
        await expect(adapter.getConfirmedSignupProfile("us-east-1_Fixture", email)).rejects.toMatchObject({ statusCode: 403 });
        await expect(adapter.getConfirmedSignupProfile("us-east-1_Fixture", email)).rejects.toMatchObject({ statusCode: 403 });
    });
    it("submits signup through the confidential client", async () => {
        const { send, adapter } = fixture();
        send.mockResolvedValueOnce({});
        await expect(adapter.signup("new@example.test", "FixturePassword!1", { givenName: "Fixture" })).resolves.toBeUndefined();
        expect(send.mock.calls[0][0]).toMatchObject({
            input: {
                ClientId: options.clientId,
                Username: "new@example.test",
                SecretHash: expect.stringMatching(/^[A-Za-z0-9+/]{43}=$/),
                UserAttributes: [{ Name: "email", Value: "new@example.test" }, { Name: "given_name", Value: "Fixture" }],
            },
        });
    });

    it("rejects duplicate signup with an email field error instead of reporting verification success", async () => {
        const { send, adapter } = fixture();
        send.mockRejectedValueOnce(err("UsernameExistsException"));
        await expect(adapter.signup("existing@example.test", "FixturePassword!123", { givenName: "Fixture", familyName: "User" }))
            .rejects.toMatchObject({ statusCode: 409, code: "CONFLICT", details: [{
                field: "email", message: "An account already exists with this email. Log in or reset your password.",
            }] });
        expect(send).toHaveBeenCalledOnce();
    });

    it("keeps signup delivery failures separate from duplicate accounts", async () => {
        const { send, adapter } = fixture();
        send.mockRejectedValueOnce(err("CodeDeliveryFailureException"));
        await expect(adapter.signup("new@example.test", "FixturePassword!123", { givenName: "Fixture", familyName: "User" }))
            .resolves.toBeUndefined();
    });

    it("keeps challenge completion and rotating refresh on their correct APIs", async () => {
        const { send, adapter } = fixture();
        const result = { AuthenticationResult: { AccessToken: "fixture-access", RefreshToken: "fixture-new-refresh" } };
        send.mockResolvedValueOnce({ ChallengeName: "SOFTWARE_TOKEN_MFA", Session: "fixture-challenge" });
        send.mockResolvedValueOnce(result).mockResolvedValueOnce(result).mockResolvedValueOnce({});
        expect(await adapter.login("fixture@example.test", "FixturePassword!1")).toMatchObject({ ChallengeName: "SOFTWARE_TOKEN_MFA" });
        expect(await adapter.respondToTotp("fixture-subject", "fixture-challenge", "123456")).toBe(result);
        expect(await adapter.refresh("fixture-old-refresh")).toBe(result);
        await adapter.revoke("fixture-new-refresh");
        expect(send.mock.calls.map(([command]) => command.constructor.name)).toEqual([
            "InitiateAuthCommand", "RespondToAuthChallengeCommand", "GetTokensFromRefreshTokenCommand", "RevokeTokenCommand",
        ]);
        expect(send.mock.calls[1][0].input.ChallengeResponses.USERNAME).toBe("fixture-subject");
        expect(send.mock.calls[2][0].input).toEqual({
            ClientId: options.clientId, ClientSecret: options.clientSecret, RefreshToken: "fixture-old-refresh",
        });
    });

    it("maps confirmation, recovery and throttling errors without SDK details", async () => {
        const { send, adapter } = fixture();
        send.mockRejectedValueOnce(err("ExpiredCodeException"));
        await expect(adapter.confirmSignup("fixture@example.test", "123456")).rejects.toMatchObject({
            statusCode: 400, code: "AUTH_CODE_EXPIRED", details: [expect.objectContaining({ field: "code" })],
        });
        send.mockRejectedValueOnce(err("UserNotFoundException"));
        await expect(adapter.forgotPassword("fixture@example.test")).resolves.toBeUndefined();
        send.mockRejectedValueOnce(err("TooManyRequestsException"));
        await expect(adapter.resetPassword("fixture@example.test", "123456", "FixturePassword!1")).rejects.toMatchObject({
            statusCode: 429,
        });
        send.mockRejectedValueOnce(err("NotAuthorizedException"));
        await expect(adapter.login("fixture@example.test", "wrong")).rejects.toMatchObject({ statusCode: 401 });
    });

    it.each(["NotAuthorizedException", "UserNotFoundException"])("gives the same login error for %s", async name => {
        const { send, adapter } = fixture();
        send.mockRejectedValueOnce(err(name));
        await expect(adapter.login("fixture@example.test", "wrong")).rejects.toMatchObject({
            statusCode: 401, code: "AUTH_INVALID_CREDENTIALS", message: "Incorrect email address or password.",
        });
    });

    it.each([
        ["CodeMismatchException", "AUTH_CODE_INVALID", 400],
        ["ExpiredCodeException", "AUTH_CODE_EXPIRED", 400],
        ["InvalidParameterException", "AUTH_CODE_INVALID", 400],
        ["LimitExceededException", "TOO_MANY_REQUESTS", 429],
        ["InternalErrorException", "SERVICE_UNAVAILABLE", 503],
    ])("maps %s to a safe verification error", async (name, code, statusCode) => {
        const { send, adapter } = fixture();
        send.mockRejectedValueOnce(err(name));
        await expect(adapter.confirmSignup("fixture@example.test", "123456")).rejects.toMatchObject({ code, statusCode });
    });

    it("keeps recovery response neutral when delivery fails", async () => {
        const { send, adapter } = fixture();
        send.mockRejectedValueOnce(err("CodeDeliveryFailureException"));
        await expect(adapter.forgotPassword("fixture@example.test")).resolves.toBeUndefined();
    });
});
