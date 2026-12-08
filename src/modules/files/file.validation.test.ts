import { describe, expect, it } from "vitest";
import {
    requestFileUploadSchema,
} from "./file.validation.js";
import { validatePdf } from "./file.service.js";
import { PDFDocument, PDFName } from "pdf-lib";

const validUpload = {
    filename: "agreement.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
    purpose: "SOURCE_PDF",
};

describe("file upload validation", () => {
    it("accepts a PDF upload request and rejects path-based names and other types", () => {
        expect(requestFileUploadSchema.safeParse(validUpload).success).toBe(true);
        expect(requestFileUploadSchema.safeParse({
            ...validUpload,
            filename: "..\\private.pdf",
        }).success).toBe(false);
        expect(requestFileUploadSchema.safeParse({
            ...validUpload,
            mimeType: "application/octet-stream",
        }).success).toBe(false);
    });

    it("rejects declared sizes above the implementation safety ceiling", () => {
        expect(requestFileUploadSchema.safeParse({
            ...validUpload,
            sizeBytes: 50 * 1024 * 1024 + 1,
        }).success).toBe(false);
    });
});

describe("PDF validation", () => {
    it("accepts structurally valid PDFs and rejects non-PDF bytes", async () => {
        const document = await PDFDocument.create();
        document.addPage();
        const bytes = Buffer.from(await document.save());

        await expect(validatePdf(bytes)).resolves.toBe(1);
        await expect(validatePdf(Buffer.from("not a PDF"))).rejects.toMatchObject({
            code: "UNSUPPORTED_MEDIA_TYPE",
        });
    });

    it("rejects active PDF actions without executing them", async () => {
        const document = await PDFDocument.create();
        document.addPage();
        document.catalog.set(PDFName.of("OpenAction"), PDFName.of("NoAction"));
        const bytes = Buffer.from(await document.save());

        await expect(validatePdf(bytes)).rejects.toMatchObject({
            code: "BAD_USER_INPUT",
        });
    });
});
