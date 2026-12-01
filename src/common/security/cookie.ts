import type { Request, Response } from "express";
import { env } from "../../config/env.js";

export const getCookie = (req: Request, name: string): string | undefined => {
    const header = req.headers.cookie;
    if (!header) return undefined;
    for (const part of header.split(";")) {
        const [rawName, ...rawValue] = part.trim().split("=");
        if (rawName === name) {
            return decodeURIComponent(rawValue.join("="));
        }
    }
    return undefined;
};

export const setRefreshCookie = (res: Response, token: string, expiresAt: Date): void => {
    const parts = [
        `${env.COOKIE_NAME}=${encodeURIComponent(token)}`,
        "HttpOnly",
        `Expires=${expiresAt.toUTCString()}`,
        "Path=/",
        `SameSite=${env.COOKIE_SAMESITE[0].toUpperCase()}${env.COOKIE_SAMESITE.slice(1)}`,
    ];
    if (env.COOKIE_SECURE === "true" || env.NODE_ENV === "production") {
        parts.push("Secure");
    }
    if (env.COOKIE_DOMAIN) parts.push(`Domain=${env.COOKIE_DOMAIN}`);
    res.appendHeader("Set-Cookie", parts.join("; "));
};

export const clearRefreshCookie = (res: Response): void => {
    const parts = [
        `${env.COOKIE_NAME}=`,
        "HttpOnly",
        "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
        "Max-Age=0",
        "Path=/",
        `SameSite=${env.COOKIE_SAMESITE[0].toUpperCase()}${env.COOKIE_SAMESITE.slice(1)}`,
    ];
    if (env.COOKIE_SECURE === "true" || env.NODE_ENV === "production") parts.push("Secure");
    if (env.COOKIE_DOMAIN) parts.push(`Domain=${env.COOKIE_DOMAIN}`);
    res.appendHeader("Set-Cookie", parts.join("; "));
};
