import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import fontkit from "@pdf-lib/fontkit";
import {
    PDFDocument,
    StandardFonts,
    rgb,
    type PDFFont,
} from "pdf-lib";

import { normalizedToPdfBounds, supportsPdfPageRotation } from "./pdf-coordinate.js";

const SIGNATURE_FONT_FILES: Readonly<Record<string, URL>> = {
    SCRIPT_1: new URL("../../../assets/fonts/Allura-Regular.ttf", import.meta.url),
    SCRIPT_2: new URL("../../../assets/fonts/GreatVibes-Regular.ttf", import.meta.url),
    SCRIPT_3: new URL("../../../assets/fonts/KaushanScript-Regular.ttf", import.meta.url),
    SCRIPT_4: new URL("../../../assets/fonts/Pacifico-Regular.ttf", import.meta.url),
    CAVEAT: new URL("../../../assets/fonts/KaushanScript-Regular.ttf", import.meta.url),
};

export interface RenderField {
    id: string;
    recipientId: string;
    type: string;
    pageNumber: number;
    x: number;
    y: number;
    width: number;
    height: number;
    required: boolean;
    readOnly: boolean;
    valueSource: string;
    configuration: unknown;
    radioGroupId: string | null;
    label: string | null;
}

export interface RenderValue {
    fieldId: string;
    value: unknown;
    status: "DRAFT" | "SUBMITTED";
    signatureArtifact?: {
        id: string;
        type: "TYPED" | "DRAWN" | "UPLOADED";
        adoptedText: string | null;
        styleId: string | null;
        renderingVersion: number;
        assetBytes: Buffer | null;
        mimeType: string | null;
    };
}

export const sha256Buffer = (value: Uint8Array): string =>
    createHash("sha256").update(value).digest("hex");

export class PdfRenderingError extends Error {
    constructor(
        public readonly code: "SOURCE_PDF_INVALID" | "SOURCE_PAGE_LIMIT_EXCEEDED" | "SOURCE_PAGE_ROTATION_UNSUPPORTED" | "FIELD_PAGE_OUT_OF_RANGE",
        message: string
    ) {
        super(message);
    }
}

export const renderSignedPdf = async (
    sourcePdf: Uint8Array,
    fields: readonly RenderField[],
    values: readonly RenderValue[],
    maxPages: number
): Promise<{ bytes: Uint8Array; pageCount: number; checksumSha256: string }> => {
    let pdf: PDFDocument;
    try {
        pdf = await PDFDocument.load(sourcePdf, {
            updateMetadata: false,
            ignoreEncryption: true,
        });
    } catch {
        throw new PdfRenderingError("SOURCE_PDF_INVALID", "Source PDF could not be parsed");
    }
    const pages = pdf.getPages();
    if (pages.length < 1 || pages.length > maxPages) {
        throw new PdfRenderingError("SOURCE_PAGE_LIMIT_EXCEEDED", "Source PDF page count exceeds the configured limit");
    }
    if (pages.some((page) => !supportsPdfPageRotation(page))) {
        throw new PdfRenderingError("SOURCE_PAGE_ROTATION_UNSUPPORTED", "Source PDF contains rotated pages which are not supported");
    }
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const valueByField = new Map(values.map((value) => [value.fieldId, value]));
    const embeddedImages = new Map<string, Awaited<ReturnType<PDFDocument["embedPng"]>>>();
    const signatureFonts = new Map<string, Promise<PDFFont>>();
    const overflow: Array<{ heading: string; text: string }> = [];

    for (const field of fields) {
        if (field.pageNumber > pages.length) {
            throw new PdfRenderingError("FIELD_PAGE_OUT_OF_RANGE", "A revision field references a page outside the source PDF");
        }
        const page = pages[field.pageNumber - 1];
        const bounds = normalizedToPdfBounds(page, field);
        const renderValue = valueByField.get(field.id);
        if (!renderValue || renderValue.status !== "SUBMITTED") continue;

        if (field.type === "SIGNATURE" || field.type === "INITIALS") {
            const artifact = renderValue.signatureArtifact;
            if (!artifact) throw new Error("Required signature artifact is missing");
            if (artifact.assetBytes) {
                const cacheKey = `${artifact.id}:${artifact.mimeType ?? ""}`;
                let image = embeddedImages.get(cacheKey);
                if (!image) {
                    if (artifact.mimeType === "image/png") {
                        image = await pdf.embedPng(artifact.assetBytes);
                    } else if (
                        artifact.mimeType === "image/jpeg" ||
                        artifact.mimeType === "image/jpg"
                    ) {
                        image = await pdf.embedJpg(artifact.assetBytes);
                    } else {
                        throw new Error("Unsupported signature image format");
                    }
                    embeddedImages.set(cacheKey, image);
                }
                const scale = Math.min(
                    bounds.width / image.width,
                    bounds.height / image.height
                );
                const imageWidth = image.width * scale;
                const imageHeight = image.height * scale;
                page.drawImage(image, {
                    x: bounds.x + (bounds.width - imageWidth) / 2,
                    y: bounds.y + (bounds.height - imageHeight) / 2,
                    width: imageWidth,
                    height: imageHeight,
                });
            } else if (artifact.type === "TYPED") {
                const signatureFont = await embedTypedSignatureFont(
                    pdf,
                    signatureFonts,
                    artifact.styleId,
                );
                drawTypedSignature(page, signatureFont, bounds, artifact.adoptedText ?? "");
            } else {
                throw new Error("Signature image artifact is unavailable");
            }
            continue;
        }

        if (field.type === "CHECKBOX") {
            const checked = renderValue.value === true;
            page.drawRectangle({
                x: bounds.x,
                y: bounds.y,
                width: bounds.width,
                height: bounds.height,
                borderColor: rgb(0, 0, 0),
                borderWidth: 1,
                color: checked ? rgb(0.15, 0.35, 0.75) : rgb(1, 1, 1),
            });
            continue;
        }

        if (field.type === "RADIO") {
            const selected = typeof renderValue.value === "string";
            page.drawEllipse({
                x: bounds.x + bounds.height / 2,
                y: bounds.y + bounds.height / 2,
                xScale: bounds.height / 2,
                yScale: bounds.height / 2,
                borderColor: rgb(0, 0, 0),
                borderWidth: 1,
                color: selected ? rgb(0.15, 0.35, 0.75) : rgb(1, 1, 1),
            });
            continue;
        }

        const text = renderFieldText(field, renderValue.value);
        if (text && !drawWrappedText(page, font, text, bounds)) {
            overflow.push({ heading: `Page ${field.pageNumber} - ${field.label || field.type}`, text });
        }
    }

    if (overflow.length) drawFieldAppendix(pdf, font, overflow);
    const bytes = await pdf.save({
        useObjectStreams: true,
        addDefaultPage: false,
        updateFieldAppearances: false,
    });
    return {
        bytes,
        pageCount: pdf.getPageCount(),
        checksumSha256: sha256Buffer(bytes),
    };
};

const embedTypedSignatureFont = (
    pdf: PDFDocument,
    fonts: Map<string, Promise<PDFFont>>,
    styleId: string | null,
): Promise<PDFFont> => {
    const file = styleId && Object.hasOwn(SIGNATURE_FONT_FILES, styleId)
        ? SIGNATURE_FONT_FILES[styleId] : SIGNATURE_FONT_FILES.SCRIPT_1;
    let font = fonts.get(file.href);
    if (!font) {
        if (fonts.size === 0) pdf.registerFontkit(fontkit);
        font = readFile(file).then((bytes) =>
            pdf.embedFont(bytes, { subset: true }),
        );
        fonts.set(file.href, font);
    }
    return font;
};

const drawTypedSignature = (
    page: ReturnType<PDFDocument["getPage"]>,
    font: PDFFont,
    bounds: { x: number; y: number; width: number; height: number },
    text: string
): void => {
    const fontSize = fitFontSize(font, text, bounds.width, bounds.height);
    const textWidth = font.widthOfTextAtSize(text, fontSize);
    page.drawText(text, {
        x: bounds.x + Math.max(0, (bounds.width - textWidth) / 2),
        y: bounds.y + bounds.height * 0.32,
        size: fontSize,
        font,
        color: rgb(0.05, 0.15, 0.25),
    });
};

const fitFontSize = (
    font: Awaited<ReturnType<PDFDocument["embedFont"]>>,
    text: string,
    width: number,
    height: number
): number => {
    let size = Math.min(18, height * 0.55);
    while (
        size > 6 &&
        font.widthOfTextAtSize(text, size) > width
    ) {
        size -= 0.5;
    }
    return size;
};

const renderFieldText = (field: RenderField, value: unknown): string => {
    const { type } = field;
    if (value === null || value === undefined) return "";
    if (type === "DROPDOWN" || type === "RADIO") {
        if (isRecord(value)) return String(value.label ?? value.value ?? "");
        const config = isRecord(field.configuration) ? field.configuration : {};
        if (Array.isArray(config.options)) {
            const option = config.options.find((entry) => isRecord(entry) && entry.value === value);
            if (isRecord(option) && typeof option.label === "string") return option.label;
        }
        return String(value);
    }
    if (type === "DATE_SIGNED" && typeof value === "string") return value.slice(0, 10);
    if (typeof value === "boolean") return value ? "Checked" : "";
    if (typeof value === "number") return String(value);
    return String(value);
};

const drawWrappedText = (
    page: ReturnType<PDFDocument["getPage"]>,
    font: Awaited<ReturnType<PDFDocument["embedFont"]>>,
    text: string,
    bounds: { x: number; y: number; width: number; height: number }
): boolean => {
    const size = Math.max(6, Math.min(12, bounds.height * 0.55));
    const maxWidth = bounds.width;
    const words = text.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
            line = candidate;
        } else {
            if (line) lines.push(line);
            line = word;
        }
    }
    if (line) lines.push(line);
    const fit = Math.floor(bounds.height / (size * 1.2));
    const complete = lines.length <= fit && lines.every((lineText) => font.widthOfTextAtSize(lineText, size) <= maxWidth);
    const marker = "See appendix";
    const visible = complete ? lines : fit >= 1 && font.widthOfTextAtSize(marker, size) <= maxWidth ? [marker] : [];
    visible.forEach((lineText, index) => {
        page.drawText(lineText, {
            x: bounds.x,
            y: bounds.y + bounds.height - size - index * size * 1.2,
            size,
            font,
            color: rgb(0.08, 0.12, 0.18),
        });
    });
    return complete;
};

function drawFieldAppendix(
    pdf: PDFDocument,
    font: Awaited<ReturnType<PDFDocument["embedFont"]>>,
    fields: Array<{ heading: string; text: string }>,
) {
    const margin = 42;
    const width = 595 - 2 * margin;
    const size = 10;
    let page = pdf.addPage([595, 842]);
    let y = 786;
    const writeLine = (line: string) => {
        if (y < margin) { page = pdf.addPage([595, 842]); y = 786; }
        page.drawText(line, { x: margin, y, size, font });
        y -= 15;
    };
    writeLine("Field value appendix");
    for (const { heading, text } of fields) {
        for (const source of ["", heading, ...text.split(/\r?\n/)]) {
            let line = "";
            for (const character of source) {
                const candidate = line + character;
                if (font.widthOfTextAtSize(candidate, size) > width) {
                    writeLine(line);
                    line = character;
                } else {
                    line = candidate;
                }
            }
            writeLine(line);
        }
    }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
