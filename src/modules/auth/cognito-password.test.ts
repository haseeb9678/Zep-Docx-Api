import { describe, expect, it } from "vitest";
import { cognitoPassword } from "./cognito-password.js";

describe("Cognito new-password policy", () => {
    it.each([
        ["verylongfixture!1", "Add an uppercase letter."],
        ["VERYLONGFIXTURE!1", "Add a lowercase letter."],
        ["FixturePassword!", "Add a number."],
        ["FixturePassword1", "Add a supported special character."],
        ["Short!1", "Use at least 15 characters."],
    ])("rejects a password missing a required class or length", (password, message) => {
        expect(cognitoPassword.safeParse(password).error?.issues.map(issue => issue.message)).toEqual([message]);
    });

    it.each(["FixturePassword!1", "Fixture Password1", "FixturePassword\\1"])("preserves a valid password exactly", password => {
        expect(cognitoPassword.parse(password)).toBe(password);
    });
});
