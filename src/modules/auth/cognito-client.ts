import { createHmac } from "node:crypto";
import {
    AdminGetUserCommand, ChangePasswordCommand, CognitoIdentityProviderClient, ConfirmForgotPasswordCommand,
    ConfirmSignUpCommand, ForgotPasswordCommand, GetTokensFromRefreshTokenCommand, GetUserCommand,
    InitiateAuthCommand, ResendConfirmationCodeCommand, RespondToAuthChallengeCommand,
    RevokeTokenCommand, SignUpCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import type { AttributeType } from "@aws-sdk/client-cognito-identity-provider";
import { AppError } from "../../common/errors/app.error.js";
import { startRequestPhase } from "../../common/observability/request-performance.js";

interface CognitoClientOptions {
    region: string;
    clientId: string;
    clientSecret: string;
}

type Attempt = "signup" | "login" | "confirm" | "reset" | "challenge" | "change";
const fieldError = (field: string, message: string, code: AppError["code"] = "BAD_USER_INPUT") =>
    new AppError(message, 400, code, [{ field, message }]);

function attributesByName(attributes: AttributeType[] | undefined) {
    return Object.fromEntries(attributes?.flatMap(attribute =>
        attribute.Name && attribute.Value !== undefined ? [[attribute.Name, attribute.Value]] : [],
    ) ?? []);
}

export function cognitoAuthError(error: unknown, attempt?: Attempt): AppError {
    const code = error instanceof Error ? error.name : "";
    switch (code) {
        case "NotAuthorizedException":
        case "UserNotFoundException":
            if (attempt === "login") return new AppError("Incorrect email address or password.", 401, "AUTH_INVALID_CREDENTIALS");
            if (attempt === "challenge") return new AppError("Your sign-in challenge expired. Log in again.", 401, "AUTH_CHALLENGE_EXPIRED");
            if (attempt === "confirm" || attempt === "reset") return fieldError("code", "Enter a valid verification code.", "AUTH_CODE_INVALID");
            if (attempt === "change") return fieldError("currentPassword", "Check your current password and try again.");
            return new AppError("Your session expired. Log in again.", 401, "UNAUTHENTICATED");
        case "UserNotConfirmedException":
            return new AppError("Confirm your email before signing in.", 403, "AUTH_EMAIL_UNVERIFIED");
        case "CodeMismatchException":
        case "EnableSoftwareTokenMFAException":
            return fieldError("code", "That code is incorrect. Check it and try again.", "AUTH_CODE_INVALID");
        case "ExpiredCodeException":
            return fieldError("code", attempt === "challenge" ? "That code expired. Enter a fresh code from your authenticator." :
                "That code expired. Request a new code.", "AUTH_CODE_EXPIRED");
        case "InvalidPasswordException":
            return fieldError("password", "Use a password that meets the listed requirements.");
        case "PasswordHistoryPolicyViolationException":
            return fieldError("password", "Choose a password you haven’t used recently.");
        case "InvalidParameterException":
            if (attempt === "signup" && error instanceof Error) {
                const missingNames = [
                    { attribute: "given_name", field: "firstName", message: "Enter your first name." },
                    { attribute: "family_name", field: "lastName", message: "Enter your last name." },
                ].filter(({ attribute }) => new RegExp(`\\b${attribute}\\b[^,;\\n]*\\brequired\\b`, "i").test(error.message))
                    .map(({ field, message }) => ({ field, message }));
                if (missingNames.length) return new AppError("Check the highlighted signup fields.", 400, "BAD_USER_INPUT", missingNames);
                // Inspect only recognized attribute diagnostics; never return the SDK message,
                // which can contain submitted values or internal pool configuration.
                const rules = [
                    { field: "email", pattern: /\bemail\s*:|^invalid email address|value at ['"]?(?:email|username)['"]?\s|^username (?:should|must|cannot|is invalid)/i,
                        message: "Enter a valid email address." },
                    { field: "firstName", pattern: /\bgiven_name\s*:|value at ['"]?given_name['"]?\s/i,
                        message: "Enter a valid first name using no more than 100 characters." },
                    { field: "lastName", pattern: /\bfamily_name\s*:|value at ['"]?family_name['"]?\s/i,
                        message: "Enter a valid last name using no more than 100 characters." },
                    { field: "password", pattern: /^password (?:did not conform|does not conform|must|cannot)|value at ['"]?password['"]?\s/i,
                        message: "Use a password that meets the listed requirements." },
                ];
                const details = rules.filter(rule => rule.pattern.test(error.message))
                    .map(({ field, message }) => ({ field, message }));
                if (details.length) return new AppError("Check the highlighted signup fields.", 400, "BAD_USER_INPUT", details);
                return new AppError("Signup could not be validated. Review your email, name and password, then try again.", 400, "BAD_USER_INPUT");
            }
            if (attempt === "confirm" || attempt === "reset") return fieldError("code", "Enter a valid verification code.", "AUTH_CODE_INVALID");
            return new AppError("Check the submitted fields and try again.", 400, "BAD_USER_INPUT");
        case "UsernameExistsException":
            if (attempt === "signup") {
                const message = "An account already exists with this email. Log in or reset your password.";
                return new AppError(message, 409, "CONFLICT", [{ field: "email", message }]);
            }
            if (attempt === "confirm" || attempt === "reset") return fieldError("code", "Enter a valid verification code.", "AUTH_CODE_INVALID");
            return new AppError("Check the submitted fields and try again.", 400, "BAD_USER_INPUT");
        case "PasswordResetRequiredException":
            return new AppError("Reset your password before signing in.", 403, "AUTH_PASSWORD_RESET_REQUIRED");
        case "CodeDeliveryFailureException":
            return new AppError("Email delivery is temporarily unavailable. Try again later.", 503, "SERVICE_UNAVAILABLE");
        case "LimitExceededException":
        case "TooManyRequestsException":
        case "TooManyFailedAttemptsException":
            return new AppError("Too many attempts. Wait before trying again.", 429, "TOO_MANY_REQUESTS");
        default:
            return new AppError("Authentication is temporarily unavailable.", 503, "SERVICE_UNAVAILABLE");
    }
}

export function createCognitoClient(
    options: CognitoClientOptions,
    client = new CognitoIdentityProviderClient({ region: options.region, maxAttempts: 1 }),
) {
    if (!options.clientId || !options.clientSecret) throw new Error("Missing confidential Cognito app configuration.");
    client.middlewareStack?.add(next => async args => {
        const done = startRequestPhase("cognito");
        try { return await next(args); } finally { done?.(); }
    }, { step: "initialize", name: "zepRequestPerformance" });
    const { clientId, clientSecret } = options;
    const hash = (username: string) => createHmac("sha256", clientSecret).update(username + clientId).digest("base64");
    const identity = (username: string) => ({ ClientId: clientId, Username: username, SecretHash: hash(username) });

    return {
        async signup(username: string, password: string, profile: { givenName: string; familyName?: string }) {
            try {
                await client.send(new SignUpCommand({
                    ...identity(username),
                    Password: password,
                    UserAttributes: [
                        { Name: "email", Value: username },
                        { Name: "given_name", Value: profile.givenName },
                        ...(profile.familyName ? [{ Name: "family_name", Value: profile.familyName }] : []),
                    ],
                }));
            } catch (error) {
                if (!(error instanceof Error) || error.name !== "CodeDeliveryFailureException") throw cognitoAuthError(error, "signup");
            }
        },
        confirmSignup: (username: string, code: string) => client.send(new ConfirmSignUpCommand({
            ...identity(username), ConfirmationCode: code, ForceAliasCreation: false,
        })).catch(error => { throw cognitoAuthError(error, "confirm"); }),
        async getConfirmedSignupProfile(userPoolId: string, email: string) {
            const result = await client.send(new AdminGetUserCommand({ UserPoolId: userPoolId, Username: email }));
            const profile = attributesByName(result.UserAttributes);
            if (!result.Enabled || result.UserStatus !== "CONFIRMED" || profile.email_verified !== "true" ||
                profile.email?.toLowerCase() !== email || !profile.sub) {
                throw new AppError("A verified Cognito profile is required.", 403, "FORBIDDEN");
            }
            return { ...profile, sub: profile.sub };
        },
        async resendConfirmation(username: string) {
            try {
                await client.send(new ResendConfirmationCodeCommand(identity(username)));
            } catch (error) {
                if (!(error instanceof Error) || !["UserNotFoundException", "InvalidParameterException", "NotAuthorizedException", "CodeDeliveryFailureException"].includes(error.name)) {
                    throw cognitoAuthError(error);
                }
            }
        },
        login: (username: string, password: string) => client.send(new InitiateAuthCommand({
            ClientId: clientId,
            AuthFlow: "USER_PASSWORD_AUTH",
            AuthParameters: { USERNAME: username, PASSWORD: password, SECRET_HASH: hash(username) },
        })).catch(error => { throw cognitoAuthError(error, "login"); }),
        respondToTotp: (username: string, session: string, code: string) => client.send(new RespondToAuthChallengeCommand({
            ClientId: clientId,
            ChallengeName: "SOFTWARE_TOKEN_MFA",
            Session: session,
            ChallengeResponses: { USERNAME: username, SOFTWARE_TOKEN_MFA_CODE: code, SECRET_HASH: hash(username) },
        })).catch(error => { throw cognitoAuthError(error, "challenge"); }),
        refresh: (refreshToken: string) => client.send(new GetTokensFromRefreshTokenCommand({
            ClientId: clientId, ClientSecret: clientSecret, RefreshToken: refreshToken,
        })).catch(error => { throw cognitoAuthError(error); }),
        revoke: (refreshToken: string) => client.send(new RevokeTokenCommand({
            ClientId: clientId, ClientSecret: clientSecret, Token: refreshToken,
        })).catch(error => { throw cognitoAuthError(error); }),
        async forgotPassword(username: string) {
            try {
                await client.send(new ForgotPasswordCommand(identity(username)));
            } catch (error) {
                if (!(error instanceof Error) || !["UserNotFoundException", "InvalidParameterException", "NotAuthorizedException", "CodeDeliveryFailureException"].includes(error.name)) {
                    throw cognitoAuthError(error);
                }
            }
        },
        resetPassword: (username: string, code: string, password: string) =>
            client.send(new ConfirmForgotPasswordCommand({
                ...identity(username), ConfirmationCode: code, Password: password,
            })).catch(error => { throw cognitoAuthError(error, "reset"); }),
        changePassword: (accessToken: string, oldPassword: string, password: string) =>
            client.send(new ChangePasswordCommand({
                AccessToken: accessToken, PreviousPassword: oldPassword, ProposedPassword: password,
            })).catch(error => { throw cognitoAuthError(error, "change"); }),
        async getVerifiedProfile(accessToken: string) {
            const result = await client.send(new GetUserCommand({ AccessToken: accessToken }))
                .catch(error => { throw cognitoAuthError(error); });
            return attributesByName(result.UserAttributes);
        },
    };
}
