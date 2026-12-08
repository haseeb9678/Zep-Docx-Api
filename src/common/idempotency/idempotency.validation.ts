import { z } from "zod";

export const idempotencyKeySchema = z.string()
    .regex(
        /^[\x21-\x7e]{8,255}$/,
        "Idempotency-Key must be 8-255 printable ASCII characters"
    );
