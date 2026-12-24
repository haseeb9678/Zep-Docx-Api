import { describe, expect, it } from "vitest";
import { degrees, PDFDict, PDFDocument, PDFName } from "pdf-lib";

import { normalizedToPdfBounds } from "./pdf-coordinate.js";
import { PdfRenderingError, renderSignedPdf } from "./pdf-renderer.service.js";

describe("Phase 8 PDF rendering", () => {
    it.each([100, 101, 297, 1000])("renders a %i-page source PDF", async (pageCount) => {
        const source = await PDFDocument.create();
        for (let page = 0; page < pageCount; page++) source.addPage();

        const rendered = await renderSignedPdf(await source.save(), [], [], 1000);

        expect(rendered.pageCount).toBe(pageCount);
        expect(rendered.bytes.length).toBeGreaterThan(0);
    }, 30_000);

    it("classifies a 1,001-page source PDF as over the configured page limit", async () => {
        const source = await PDFDocument.create();
        for (let page = 0; page < 1001; page++) source.addPage();

        await expect(renderSignedPdf(await source.save(), [], [], 1000)).rejects.toMatchObject({
            code: "SOURCE_PAGE_LIMIT_EXCEEDED",
        } satisfies Partial<PdfRenderingError>);
    }, 30_000);

    it("rejects rotated source pages before finalization even without fields", async () => {
        const source = await PDFDocument.create();
        source.addPage().setRotation(degrees(90));

        await expect(renderSignedPdf(await source.save(), [], [], 1000)).rejects.toMatchObject({
            code: "SOURCE_PAGE_ROTATION_UNSUPPORTED",
        } satisfies Partial<PdfRenderingError>);
    });

    it("transforms normalized top-left coordinates to PDF bottom-left coordinates", async () => {
        const pdf = await PDFDocument.create();
        const page = pdf.addPage([600, 800]);
        expect(normalizedToPdfBounds(page, {
            pageNumber: 1,
            x: 0.25,
            y: 0.5,
            width: 0.5,
            height: 0.25,
        })).toEqual({
            x: 150,
            y: 200,
            width: 300,
            height: 200,
        });
    });

    it("renders a signed PDF and reports trusted checksums", async () => {
        const source = await PDFDocument.create();
        source.addPage([600, 800]);
        const sourceBytes = await source.save();
        const rendered = await renderSignedPdf(
            sourceBytes,
            [{
                id: "82c3d20e-f51f-4565-8529-6da4c145bc47",
                recipientId: "d27f61a5-9091-4596-9d02-f7dd7728a9e3",
                type: "TEXT",
                pageNumber: 1,
                x: 0.1,
                y: 0.1,
                width: 0.3,
                height: 0.1,
                required: true,
                readOnly: false,
                valueSource: "MANUAL",
                configuration: {},
                radioGroupId: null,
                label: "Name",
            }],
            [{
                fieldId: "82c3d20e-f51f-4565-8529-6da4c145bc47",
                value: "Alex Example",
                status: "SUBMITTED",
            }],
            100
        );

        expect(rendered.pageCount).toBe(1);
        expect(rendered.bytes.length).toBeGreaterThan(100);
        expect(rendered.checksumSha256).toMatch(/^[0-9a-f]{64}$/);
    });

    it("renders metadata-only typed signatures with their selected style font", async () => {
        const source = await PDFDocument.create();
        source.addPage([600, 800]);
        const sourceBytes = await source.save();
        const field = {
            id: "signature",
            recipientId: "signer",
            type: "SIGNATURE",
            pageNumber: 1,
            x: 0.1,
            y: 0.1,
            width: 0.4,
            height: 0.1,
            required: true,
            readOnly: false,
            valueSource: "MANUAL",
            configuration: {},
            radioGroupId: null,
            label: "Signature",
        };
        const styles = [
            ["SCRIPT_1", "Allura"],
            ["SCRIPT_2", "GreatVibes"],
            ["SCRIPT_3", "KaushanScript"],
            ["SCRIPT_4", "Pacifico"],
            ["CAVEAT", "KaushanScript"],
        ] as const;

        for (const [styleId, expectedFontName] of styles) {
            const rendered = await renderSignedPdf(sourceBytes, [field], [{
                fieldId: field.id,
                value: "Alex Example",
                status: "SUBMITTED",
                signatureArtifact: {
                    id: `artifact-${styleId}`,
                    type: "TYPED",
                    adoptedText: "Alex Example",
                    styleId,
                    renderingVersion: 1,
                    assetBytes: null,
                    mimeType: null,
                },
            }], 10);
            const pdf = await PDFDocument.load(rendered.bytes);
            const fonts = pdf.getPage(0).node.Resources()?.lookup(PDFName.of("Font"), PDFDict);
            const embeddedFontNames = fonts?.values().map((entry) =>
                pdf.context.lookup(entry, PDFDict)
                    .lookup(PDFName.of("BaseFont"), PDFName)
                    .decodeText(),
            ) ?? [];

            expect(embeddedFontNames.some((name) => name.includes(expectedFontName))).toBe(true);
        }
    });

    it("appends long field text when it cannot fit its issued bounds", async () => {
        const source = await PDFDocument.create();
        source.addPage([600, 800]);
        const field = {
            id: "notes", recipientId: "signer", type: "TEXTAREA", pageNumber: 1,
            x: 0.1, y: 0.1, width: 0.15, height: 0.02, required: true, readOnly: false,
            valueSource: "MANUAL", configuration: {}, radioGroupId: null, label: "Notes",
        };
        const result = await renderSignedPdf(await source.save(), [field], [{
            fieldId: field.id, value: ("This is a long note that must stay in the signed agreement. ").repeat(40),
            status: "SUBMITTED",
        }], 10);
        expect(result.pageCount).toBeGreaterThan(1);
        expect((await PDFDocument.load(result.bytes)).getPageCount()).toBe(result.pageCount);
    });
});
