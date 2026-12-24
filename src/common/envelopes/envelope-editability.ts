import { AppError } from "../errors/app.error.js";

export const recipientVisibilityEditableStatuses = ["DRAFT", "SENT", "IN_PROGRESS"] as const;

export const assertRecipientVisibilityEditable = (status: string): void => {
    if (!recipientVisibilityEditableStatuses.some((editable) => editable === status)) {
        throw new AppError("Recipient visibility can only be changed on draft, sent, or in-progress envelopes", 409, "CONFLICT");
    }
};

export const assertDraftEnvelope = (status: string): void => {
    if (status !== "DRAFT") {
        throw new AppError("Only draft envelopes can be modified", 409, "CONFLICT");
    }
};
