import * as argon2 from "argon2";

// Argon2id configuration
const passwordHashOptions: argon2.HashOptions = {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
    hashLength: 32,
};

// Hash a plain-text password
export const hashPassword = async (
    password: string
): Promise<string> => {
    return argon2.hash(password, passwordHashOptions);
};

// Verify a password against its stored hash
export const verifyPassword = async (
    password: string,
    passwordHash: string
): Promise<boolean> => {
    return argon2.verify(passwordHash, password);
};

// Check whether an existing hash needs upgrading
export const needsPasswordRehash = (
    passwordHash: string
): boolean => {
    return argon2.needsRehash(
        passwordHash,
        passwordHashOptions
    );
};