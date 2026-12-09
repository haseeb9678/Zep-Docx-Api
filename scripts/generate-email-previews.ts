import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { createEmailPreviews } from "../src/infrastructure/email/email.previews.js";

const previews = Object.entries(createEmailPreviews());
const outputDirectory = new URL("../docs/email-previews/", import.meta.url);
await mkdir(outputDirectory, { recursive: true });
await Promise.all(previews.map(([name, email]) =>
    writeFile(new URL(`${name}.html`, outputDirectory), email.html, "utf8")
));

console.log(`Generated ${previews.length} email previews in ${fileURLToPath(outputDirectory)}`);
