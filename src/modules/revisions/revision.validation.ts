import { env } from "../../config/env.js";
import type { EnvelopeValidationResult, ValidationIssue } from "./revision.types.js";

interface EnvelopeForValidation {
    id: string;
    status: string;
    configurationVersion: number;
    structuralVersion: number;
    expiresAt: Date | null;
    signingMode: "SEQUENTIAL" | "PARALLEL";
    document: {
        id: string;
        pageCount: number;
        deletedAt: Date | null;
        sourceAsset: {
            ownerId: string | null;
            status: string;
            purpose: string;
            checksum: string | null;
            verifiedAt: Date | null;
            pdfPageCount: number | null;
        };
    } | null;
}

interface ValidationRecipient {
    id: string;
    role: "SIGNER" | "APPROVER" | "CC";
    signingOrder: number;
    name: string;
    email: string;
}

interface ValidationField {
    id: string;
    recipientId: string;
    type: string;
    pageNumber: number;
    x: number;
    y: number;
    width: number;
    height: number;
    required: boolean;
    valueSource: string;
    readOnly: boolean;
    configuration: unknown;
}

export const validateEnvelopeConfiguration = (
    envelope: EnvelopeForValidation,
    recipients: readonly ValidationRecipient[],
    fields: readonly ValidationField[]
): EnvelopeValidationResult => {
    const errors: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];
    const document = envelope.document;

    if (!document || document.deletedAt !== null) {
        errors.push({
            code: "DOCUMENT_MISSING",
            message: "Exactly one active working document is required",
        });
    } else {
        const asset = document.sourceAsset;
        if (
            asset.status !== "READY" ||
            asset.purpose !== "SOURCE_PDF" ||
            !asset.checksum ||
            !asset.verifiedAt ||
            asset.pdfPageCount !== document.pageCount
        ) {
            errors.push({
                code: "SOURCE_PDF_UNVERIFIED",
                message: "The source document must be a trusted verified PDF",
            });
        }
    }

    if (recipients.length > env.MAX_RECIPIENTS_PER_ENVELOPE) {
        errors.push({
            code: "RECIPIENT_LIMIT_EXCEEDED",
            message: "Recipient count exceeds the configured limit",
        });
    }
    const required = recipients.filter(({ role }) => role !== "CC");
    const signers = recipients.filter(({ role }) => role === "SIGNER");
    if (signers.length === 0) {
        errors.push({
            code: "SIGNER_MISSING",
            message: "At least one signer recipient is required",
        });
    }
    if (required.length === 0) {
        errors.push({
            code: "REQUIRED_RECIPIENT_MISSING",
            message: "At least one signer or approver is required",
        });
    }
    if (recipients.length === 0) {
        errors.push({
            code: "RECIPIENTS_MISSING",
            message: "At least one recipient is required",
        });
    }

    if (envelope.signingMode === "SEQUENTIAL") {
        const orders = required
            .map(({ signingOrder }) => signingOrder)
            .sort((a, b) => a - b);
        if (
            required.some(({ signingOrder }) => signingOrder <= 0) ||
            orders.some((order, index) => order !== index + 1)
        ) {
            errors.push({
                code: "INVALID_SIGNING_ORDER",
                message: "Sequential signing orders must contain every required recipient exactly once",
            });
        }
    }

    if (envelope.expiresAt && envelope.expiresAt <= new Date()) {
        errors.push({
            code: "ENVELOPE_ALREADY_EXPIRED",
            message: "Envelope expiration must be in the future",
        });
    }

    const recipientIds = new Set(recipients.map(({ id }) => id));
    if (fields.length > env.MAX_FIELDS_PER_ENVELOPE) {
        errors.push({
            code: "FIELD_LIMIT_EXCEEDED",
            message: "Field count exceeds the configured limit",
        });
    }
    for (const field of fields) {
        if (!recipientIds.has(field.recipientId)) {
            errors.push({
                code: "FIELD_RECIPIENT_MISSING",
                fieldId: field.id,
                message: "Field references a removed or unknown recipient",
            });
            continue;
        }
        const recipient = recipients.find(({ id }) => id === field.recipientId);
        if (recipient?.role === "CC") {
            errors.push({
                code: "CC_FIELD_NOT_ALLOWED",
                fieldId: field.id,
                recipientId: recipient.id,
                message: "CC recipients cannot own signing fields",
            });
        }
        if (
            document &&
            (
                field.pageNumber < 1 ||
                field.pageNumber > document.pageCount ||
                field.x < 0 ||
                field.y < 0 ||
                field.width <= 0 ||
                field.height <= 0 ||
                field.x + field.width > 1 ||
                field.y + field.height > 1
            )
        ) {
            errors.push({
                code: "INVALID_FIELD_GEOMETRY",
                fieldId: field.id,
                recipientId: field.recipientId,
                message: "Field geometry or page number is invalid",
            });
        }
        if (field.type === "DATE_SIGNED" && field.valueSource !== "SYSTEM") {
            errors.push({
                code: "DATE_SIGNED_SOURCE_INVALID",
                fieldId: field.id,
                recipientId: field.recipientId,
                message: "DATE_SIGNED fields must use the SYSTEM value source",
            });
        }
        if (field.valueSource === "PREFILLED") {
            const config = isRecord(field.configuration)
                ? field.configuration
                : {};
            if (!Object.hasOwn(config, "prefilledValue")) {
                errors.push({
                    code: "PREFILLED_VALUE_MISSING",
                    fieldId: field.id,
                    recipientId: field.recipientId,
                    message: "Prefilled fields require a prefilledValue",
                });
            }
        }
        if (field.type === "DROPDOWN" || field.type === "RADIO") {
            const config = isRecord(field.configuration)
                ? field.configuration
                : {};
            if (field.type === "DROPDOWN") {
                if (
                    !Array.isArray(config.options) ||
                    config.options.length < 2 ||
                    config.options.length > env.MAX_FIELD_OPTIONS
                ) {
                    errors.push({
                        code: "CHOICE_OPTIONS_INVALID",
                        fieldId: field.id,
                        recipientId: field.recipientId,
                        message: "Dropdown fields require two or more unique bounded options",
                    });
                }
            } else if (
                typeof config.optionValue !== "string" ||
                config.optionValue.trim().length === 0
            ) {
                errors.push({
                    code: "RADIO_OPTION_INVALID",
                    fieldId: field.id,
                    recipientId: field.recipientId,
                    message: "Radio fields require a non-empty optionValue",
                });
            }
        }
    }

    for (const signer of signers) {
        const hasSignature = fields.some((field) =>
            field.recipientId === signer.id &&
            field.type === "SIGNATURE" &&
            field.required
        );
        if (!hasSignature) {
            errors.push({
                code: "SIGNER_SIGNATURE_FIELD_MISSING",
                recipientId: signer.id,
                message: "The assigned signer requires a required signature field",
            });
        }
    }

    return {
        valid: errors.length === 0,
        configurationVersion: envelope.configurationVersion,
        structuralVersion: envelope.structuralVersion,
        errors,
        warnings,
    };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
