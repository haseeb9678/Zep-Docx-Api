import { describe, expect, it } from "vitest";
import {
    requestFileUploadSchema,
} from "./file.validation.js";
import { validatePdf } from "./file.service.js";
import { degrees, PDFDocument, PDFName } from "pdf-lib";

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

    it("accepts exactly 100 MiB", () => {
        expect(requestFileUploadSchema.safeParse({ ...validUpload, sizeBytes: 104857600 }).success).toBe(true);
    });

    it("rejects declared sizes above the implementation safety ceiling", () => {
        expect(requestFileUploadSchema.safeParse({
            ...validUpload,
            sizeBytes: 100 * 1024 * 1024 + 1,
        }).success).toBe(false);
    });
});

describe("PDF validation", () => {
    it.each([100, 101, 297, 1000])("accepts a %i-page PDF up to the configured source limit", async (pageCount) => {
        const document = await PDFDocument.create();
        for (let page = 0; page < pageCount; page++) document.addPage();

        await expect(validatePdf(Buffer.from(await document.save()))).resolves.toBe(pageCount);
    });

    it("rejects a 1,001-page PDF above the configured source limit", async () => {
        const document = await PDFDocument.create();
        for (let page = 0; page < 1001; page++) document.addPage();

        await expect(validatePdf(Buffer.from(await document.save()))).rejects.toMatchObject({
            code: "BAD_USER_INPUT",
        });
    });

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

    it("rejects PDFs with an encryption dictionary", async () => {
        const document = await PDFDocument.create();
        document.addPage();
        document.context.trailerInfo.Encrypt = document.context.register(document.context.obj({ Filter: "Standard", V: 1, R: 2 }));
        const bytes = Buffer.from(await document.save({ useObjectStreams: false }));
        await expect(validatePdf(bytes)).rejects.toMatchObject({ code: "BAD_USER_INPUT" });
    });

    it("rejects rotated pages during upload verification", async () => {
        const document = await PDFDocument.create();
        document.addPage().setRotation(degrees(90));

        await expect(validatePdf(Buffer.from(await document.save()))).rejects.toMatchObject({
            code: "BAD_USER_INPUT",
            message: "PDF pages with rotation are not supported",
        });
    });
});
