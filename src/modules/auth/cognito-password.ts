import { z } from "zod";

const specialCharacters = "^$*.[]{}()?\"!@#%&/\\,><':;|_~`=+-";
export const cognitoPassword = z.string({ error: "Enter a password." }).superRefine((password, context) => {
    const length = Array.from(password).length;
    const checks: [boolean, string][] = [
        [length >= 15, "Use at least 15 characters."],
        [length <= 256, "Use no more than 256 characters."],
        [/[A-Z]/.test(password), "Add an uppercase letter."],
        [/[a-z]/.test(password), "Add a lowercase letter."],
        [/[0-9]/.test(password), "Add a number."],
        [Array.from(password).some(character => specialCharacters.includes(character)) || /[^ ] +[^ ]/.test(password), "Add a supported special character."],
        [!/^\s|\s$|[\r\n]/u.test(password), "Remove leading or trailing whitespace and line breaks."],
    ];
    for (const [passed, message] of checks) {
        if (!passed) context.addIssue({ code: "custom", message });
    }
});
