import { ZxcvbnFactory } from "@zxcvbn-ts/core";
import { adjacencyGraphs, dictionary as commonWords } from "@zxcvbn-ts/language-common";
import { dictionary as englishWords } from "@zxcvbn-ts/language-en";

const estimator = new ZxcvbnFactory({
    graphs: adjacencyGraphs,
    dictionary: { ...commonWords, ...englishWords },
    maxLength: 256, // 128 Unicode code points can occupy up to 256 UTF-16 code units.
});

export const passesPasswordStrengthCheck = (password: string): boolean =>
    estimator.check(password, ["zepdocx", "zep docx", "zep-dot"]).guesses >= 100_000_000;
