import { AppError } from "../errors/app.error.js";

export const assertDraftEnvelope = (status: string): void => {
    if (status !== "DRAFT") {
        throw new AppError("Only draft envelopes can be modified", 409, "CONFLICT");
    }
};
