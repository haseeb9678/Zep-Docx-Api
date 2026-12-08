import { describe, expect, it } from "vitest";

import { validateSignaturePng } from "./signing-asset.service.js";

describe("signature PNG validation", () => {
    it("accepts a valid PNG and returns its verified dimensions", async () => {
        const png = Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
        );
        await expect(validateSignaturePng(png)).resolves.toEqual({ width: 1, height: 1 });
    });

    it("rejects malformed image data", async () => {
        await expect(validateSignaturePng(Buffer.from("not a png"))).rejects.toThrow(
            "Signature must be a valid PNG image",
        );
    });

    it("rejects images exceeding the pixel bound before decoding", async () => {
        const pngHeader = Buffer.alloc(33);
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(pngHeader, 0);
        pngHeader.write("IHDR", 12, "ascii");
        pngHeader.writeUInt32BE(4096, 16);
        pngHeader.writeUInt32BE(4096, 20);
        await expect(validateSignaturePng(pngHeader)).rejects.toThrow(
            "Signature image dimensions exceed the supported limit",
        );
    });
});
