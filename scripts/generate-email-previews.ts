import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
    renderNewLoginEmail,
    renderPasswordChangedEmail,
    renderPasswordResetEmail,
    renderVerificationEmail,
    renderWelcomeEmail,
} from "../src/infrastructure/email/email.templates.js";

const config = {
    brandName: "Zep Docx",
    clientUrl: "https://app.example.test",
    supportEmail: "support@example.test",
};

const previews = {
    "verification.html": renderVerificationEmail(config, {
        firstName: "Ada",
        token: "preview-token-not-valid",
        expiresInMinutes: 60,
    }),
    "welcome.html": renderWelcomeEmail(config, { firstName: "Ada" }),
    "password-reset.html": renderPasswordResetEmail(config, {
        firstName: "Ada",
        token: "preview-token-not-valid",
        expiresInMinutes: 30,
    }),
    "password-changed.html": renderPasswordChangedEmail(config, {
        firstName: "Ada",
        changedAt: new Date("2026-01-15T12:00:00.000Z"),
    }),
    "new-login.html": renderNewLoginEmail(config, {
        firstName: "Ada",
        loggedInAt: new Date("2026-01-15T12:00:00.000Z"),
        ipAddress: "203.0.113.42",
        userAgent: "Preview browser",
    }),
};

const outputDirectory = resolve(process.cwd(), "docs", "email-previews");
await mkdir(outputDirectory, { recursive: true });

await Promise.all(
    Object.entries(previews).map(([filename, email]) =>
        writeFile(resolve(outputDirectory, filename), email.html, "utf8")
    )
);

console.log(`Generated ${Object.keys(previews).length} email previews in ${outputDirectory}`);
