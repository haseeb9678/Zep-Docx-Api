import { z } from "zod";

const mailbox = z.email();

export const hasHeaderControls = (value: string) => /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value);
export const isEmailMailbox = (value: string) => !hasHeaderControls(value) && mailbox.safeParse(value).success;

export const isEmailFrom = (value: string) => {
    if (hasHeaderControls(value)) return false;
    const match = /^(?:[^<>]*<([^<>]+)>|([^<>]+))$/.exec(value.trim());
    return isEmailMailbox((match?.[1] ?? match?.[2] ?? "").trim());
};
