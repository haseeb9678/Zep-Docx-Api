import { EmailProviderError } from "./email.provider.error.js";
import type { EmailFailureDisposition, EmailProviderDiagnostics } from "./email.provider.error.js";

export type SesCredentialMethod = "vercel_oidc" | "aws_profile" | "lambda_execution_role" |
    "environment" | "web_identity" | "container_role" | "default_chain";

interface SesFailureContext {
    awsRegion: string;
    credentialMethod: SesCredentialMethod;
}

const credentials = new Set([
    "CredentialsProviderError", "TokenProviderError", "AccessTokenMissingError", "RefreshAccessTokenFailedError",
    "ExpiredToken", "ExpiredTokenException", "InvalidClientTokenId", "InvalidIdentityToken", "InvalidSignatureException",
    "InvalidToken", "SignatureDoesNotMatch", "UnrecognizedClientException", "MissingAuthenticationToken",
    "IDPRejectedClaim", "InvalidGrantException", "UnauthorizedException", "TokenRefreshRequired",
]);
const permission = new Set(["AccessDenied", "AccessDeniedException", "Forbidden", "ForbiddenException"]);
const configuration = new Set([
    "AccountSuspendedException", "MailFromDomainNotVerifiedException", "NotFoundException", "SendingPausedException",
]);
const throttling = new Set([
    "LimitExceededException", "Throttling", "ThrottlingException", "TooManyRequestsException", "RequestLimitExceeded",
]);
const rejection = new Set(["MessageRejected", "MessageRejectedException", "BadRequestException", "ValidationException"]);
const preconnect = new Set(["EAI_AGAIN", "ENOTFOUND", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH"]);
const diagnosticNames = new Set([
    ...credentials, ...permission, ...configuration, ...throttling, ...rejection,
    "AbortError", "TimeoutError", "RequestTimeout", "RequestTimeoutException", "NetworkingError",
    "InternalFailure", "InternalServerException", "ServiceUnavailable", "ServiceUnavailableException", "Error",
]);

export function sesFailure(
    context: SesFailureContext,
    category: string,
    disposition: EmailFailureDisposition,
    errorMessage: string,
    statusCode?: number,
    metadata?: Pick<EmailProviderDiagnostics, "awsExceptionName" | "awsRequestId">,
): EmailProviderError {
    return new EmailProviderError("ses", category, statusCode, disposition, { ...context, ...metadata, errorMessage });
}

export function classifySesFailure(error: unknown, context: SesFailureContext, from: string, to: string): EmailProviderError {
    const failure = error as {
        name?: string;
        code?: string;
        cause?: { code?: string };
        message?: string;
        $metadata?: { httpStatusCode?: number; requestId?: string };
    } | null;
    const rawStatus = failure?.$metadata?.httpStatusCode;
    const status = typeof rawStatus === "number" && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599
        ? rawStatus : undefined;
    const name = failure?.name ?? "";
    const message = typeof failure?.message === "string" ? failure.message : "";
    const requestId = failure?.$metadata?.requestId;
    const metadata = {
        awsExceptionName: diagnosticNames.has(name) ? name : "UnknownError",
        // SES and STS use UUID request IDs. Omit arbitrary strings in this field.
        ...(typeof requestId === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId)
            && { awsRequestId: requestId }),
    };
    // AWS messages can include recipient addresses, signed request details, or submitted content.
    // Use controlled summaries in logs and inspect the raw message only for classification.
    const fail = (category: string, disposition: EmailFailureDisposition, summary: string) =>
        sesFailure(context, category, disposition, summary, status, metadata);

    if (credentials.has(name) || status === 401) {
        return fail("credentials", "configuration", "AWS credentials could not be resolved or authenticated. Check the worker credential source.");
    }
    if (permission.has(name) || status === 403) {
        return fail("aws_access_denied", "configuration", "AWS denied the operation. Check the sending identity policy and the runtime role permissions.");
    }
    if (status === 429 || throttling.has(name)) {
        return /daily message quota exceeded/i.test(message)
            ? fail("daily_quota", "quota", "SES rejected the request because the daily sending quota was reached.")
            : fail("throttled", "throttled", "SES throttled the send request.");
    }
    if (configuration.has(name) || ((name === "BadRequestException" || status === 400) && /configuration set/i.test(message))) {
        return fail("invalid_configuration", "configuration", "AWS rejected the SES sender, configuration set, or account sending configuration.");
    }
    if (rejection.has(name) || (status !== undefined && status >= 400 && status < 500 && status !== 408)) {
        if (/address(?:es)? (?:is|are) not verified|identities failed the check|recipient(?: email address)? (?:is )?not verified/i.test(message)) {
            const identities = new Set(message.toLowerCase().match(/[^\s,;:<>()"'\[\]]+@[^\s,;:<>()"'\[\]]+/g));
            const recipient = identities.has(to.toLowerCase());
            const sender = identities.has(from.toLowerCase());
            if (recipient && !sender) {
                return fail("unverified_recipient", "permanent", "SES rejected the recipient identity. Verify the recipient in this region while the account is in the sandbox.");
            }
            if (sender && !recipient) {
                return fail("unverified_sender", "configuration", "SES rejected the sender identity. Verify the sender in the configured region.");
            }
            return fail("unverified_identity", "permanent", "SES reported an unverified identity. Check the sender and, in the sandbox, the recipient.");
        }
        return fail("rejected", "permanent", "SES rejected the message.");
    }
    if (status === undefined && preconnect.has(failure?.code ?? failure?.cause?.code ?? "")) {
        return fail("preconnect_failure", "transient", "A DNS or connection failure prevented the request from reaching SES.");
    }
    return fail("acceptance_unknown", "ambiguous", "SES acceptance could not be determined. Automatic replay is suppressed.");
}
