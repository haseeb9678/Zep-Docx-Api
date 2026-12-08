import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 44;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const CONTENT_BOTTOM = 56;
const FONT_DIRECTORY = fileURLToPath(new URL("../../../assets/fonts/", import.meta.url));

const palette = {
    ink: rgb(0.10, 0.16, 0.22),
    slate: rgb(0.25, 0.33, 0.40),
    muted: rgb(0.40, 0.47, 0.53),
    border: rgb(0.86, 0.89, 0.91),
    panel: rgb(0.97, 0.98, 0.985),
    teal: rgb(0.05, 0.42, 0.40),
    tealPale: rgb(0.91, 0.97, 0.96),
    white: rgb(1, 1, 1),
    green: rgb(0.12, 0.43, 0.31),
    red: rgb(0.63, 0.20, 0.19),
};

const fontBytes = {
    inter: readFile(`${FONT_DIRECTORY}Inter[opsz,wght].ttf`),
    mono: readFile(`${FONT_DIRECTORY}IBMPlexMono-Regular.ttf`),
};

type Recipient = {
    name: string;
    email: string;
    role: string;
    signingOrder?: number;
    status: string;
    viewedAt?: string | null;
    completedAt: string | null;
    ipAddress?: string | null;
    authenticationMethod?: string | null;
    signatureMethods?: string[];
};

type AuditEvent = {
    eventType: string;
    createdAt: string;
    actorName?: string | null;
    actorType?: string | null;
    ipAddress?: string | null;
};

export interface AuditCertificateInput {
    envelopeId: string;
    revisionId: string;
    revisionNumber: number;
    title: string;
    documentName: string;
    sourceChecksum: string;
    signedPdfChecksum: string;
    signingMode: "SEQUENTIAL" | "PARALLEL";
    issuedAt: string;
    completedAt: string;
    renderingVersion: number;
    generatedAt?: string;
    signedPdfGeneratedAt?: string;
    certificateId?: string;
    signedDocumentId?: string;
    creatorName?: string | null;
    creatorEmail?: string | null;
    createdAt?: string | null;
    sentAt?: string | null;
    originalChecksum?: string | null;
    recipients: Recipient[];
    consents: Array<{
        recipientName: string;
        policyVersion: string;
        consentTextHash: string;
        acceptedAt: string;
    }>;
    auditTimeline: AuditEvent[];
}

interface CertificateFonts {
    regular: PDFFont;
    medium: PDFFont;
    semibold: PDFFont;
    bold: PDFFont;
    mono: PDFFont;
    fallback: PDFFont | null;
}

const variationWeights = new WeakMap<Uint8Array, number>();

function getVariation(bytes: Uint8Array, weight: number) {
    const font = fontkit.create(bytes);
    if (!("getVariation" in font) || typeof font.getVariation !== "function") {
        throw new Error("The bundled font does not support variable-font instancing");
    }
    return withMappedGlyphs(font.getVariation({ wght: weight, opsz: 16 }));
}

function withMappedGlyphs<T extends ReturnType<typeof fontkit.create>>(font: T): T {
    const questionGlyphId = font.glyphForCodePoint(0x3f).id;
    const mappedCharacters = font.characterSet.filter((codePoint) =>
        codePoint === 0x3f || font.glyphForCodePoint(codePoint).id !== questionGlyphId,
    );
    const mappedFont = Object.create(font) as T;
    Object.defineProperty(mappedFont, "characterSet", { value: mappedCharacters });
    return mappedFont;
}

const fontkitWithLocalFallback = {
    create(bytes: Uint8Array) {
        const weight = variationWeights.get(bytes);
        if (weight !== undefined) return getVariation(bytes, weight);
        return withMappedGlyphs(fontkit.create(bytes));
    },
};

function isValidDate(value: string | null | undefined): value is string {
    return typeof value === "string" && !Number.isNaN(new Date(value).getTime());
}

function formatUtc(value: string | null | undefined): string {
    if (!isValidDate(value)) return "Not recorded";
    return `${new Date(value).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, "")} UTC`;
}

function displayText(value: string | null | undefined): string {
    return value?.trim() || "Not recorded";
}

const fontCharacterSets = new WeakMap<PDFFont, Set<number>>();

function fontHasCodePoint(font: PDFFont, codePoint: number): boolean {
    let characters = fontCharacterSets.get(font);
    if (!characters) {
        characters = new Set(font.getCharacterSet());
        fontCharacterSets.set(font, characters);
    }
    return characters.has(codePoint);
}

function fontForCodePoint(codePoint: number, fonts: CertificateFonts, preferred = fonts.regular): PDFFont {
    if (fontHasCodePoint(preferred, codePoint)) return preferred;
    if (fontHasCodePoint(fonts.regular, codePoint)) return fonts.regular;
    if (fonts.fallback && fontHasCodePoint(fonts.fallback, codePoint)) return fonts.fallback;
    if (fontHasCodePoint(fonts.mono, codePoint)) return fonts.mono;
    return fonts.regular;
}

function needsFallback(value: unknown, fonts: CertificateFonts): boolean {
    if (typeof value === "string") {
        return Array.from(value).some((character) => {
            const codePoint = character.codePointAt(0) ?? 0;
            return !fontHasCodePoint(fonts.regular, codePoint) && !fontHasCodePoint(fonts.mono, codePoint);
        });
    }
    if (Array.isArray(value)) return value.some((entry) => needsFallback(entry, fonts));
    if (value && typeof value === "object") {
        return Object.values(value).some((entry) => needsFallback(entry, fonts));
    }
    return false;
}

function textRuns(
    text: string,
    fonts: CertificateFonts,
    preferred = fonts.regular,
): Array<{ font: PDFFont; text: string }> {
    const runs: Array<{ font: PDFFont; text: string }> = [];
    for (const character of Array.from(text)) {
        let renderedCharacter = character;
        let codePoint = renderedCharacter.codePointAt(0) ?? 0;
        const supportsCharacter = (candidate: PDFFont) => fontHasCodePoint(candidate, codePoint);
        if (
            !supportsCharacter(preferred) &&
            !supportsCharacter(fonts.regular) &&
            !(fonts.fallback && supportsCharacter(fonts.fallback)) &&
            !supportsCharacter(fonts.mono)
        ) {
            renderedCharacter = fontHasCodePoint(fonts.regular, 0xfffd) ? "\uFFFD" : "?";
            codePoint = renderedCharacter.codePointAt(0) ?? 63;
        }
        const font = fontForCodePoint(codePoint, fonts, preferred);
        const last = runs[runs.length - 1];
        if (last?.font === font) last.text += renderedCharacter;
        else runs.push({ font, text: renderedCharacter });
    }
    return runs;
}

function textWidth(text: string, size: number, fonts: CertificateFonts, preferred = fonts.regular): number {
    return textRuns(text, fonts, preferred).reduce(
        (width, run) => width + run.font.widthOfTextAtSize(run.text, size),
        0,
    );
}

function wrapText(text: string, maxWidth: number, size: number, fonts: CertificateFonts): string[] {
    const normalized = text.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();
    if (!normalized) return [""];
    const lines: string[] = [];
    for (const paragraph of normalized.split("\n")) {
        let line = "";
        for (const word of paragraph.split(" ")) {
            const candidate = line ? `${line} ${word}` : word;
            if (textWidth(candidate, size, fonts) <= maxWidth) {
                line = candidate;
                continue;
            }
            if (line) lines.push(line);
            line = "";
            let segment = "";
            for (const character of Array.from(word)) {
                const next = segment + character;
                if (segment && textWidth(next, size, fonts) > maxWidth) {
                    lines.push(segment);
                    segment = character;
                } else {
                    segment = next;
                }
            }
            line = segment;
        }
        if (line) lines.push(line);
    }
    return lines.length ? lines : [""];
}

function drawTextRuns(
    page: PDFPage,
    text: string,
    x: number,
    y: number,
    size: number,
    color: RGB,
    fonts: CertificateFonts,
    face: "regular" | "medium" | "semibold" | "bold" | "mono" = "regular",
): void {
    let cursor = x;
    const preferred = fonts[face];
    for (const run of textRuns(text, fonts, preferred)) {
        page.drawText(run.text, { x: cursor, y, size, font: run.font, color });
        cursor += run.font.widthOfTextAtSize(run.text, size);
    }
}

function drawWrapped(
    page: PDFPage,
    text: string,
    x: number,
    top: number,
    width: number,
    size: number,
    lineHeight: number,
    color: RGB,
    fonts: CertificateFonts,
): number {
    const lines = wrapText(text, width, size, fonts);
    lines.forEach((line, index) => {
        drawTextRuns(page, line, x, top - size - index * lineHeight, size, color, fonts);
    });
    return lines.length * lineHeight;
}

function drawRule(page: PDFPage, y: number): void {
    page.drawLine({
        start: { x: MARGIN, y },
        end: { x: PAGE_WIDTH - MARGIN, y },
        thickness: 0.7,
        color: palette.border,
    });
}

export const renderAuditCertificate = async (
    input: AuditCertificateInput,
): Promise<{ bytes: Uint8Array; checksumSha256: string; pageCount: number }> => {
    const [interBytes, monoBytes] = await Promise.all([
        fontBytes.inter,
        fontBytes.mono,
    ]);
    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkitWithLocalFallback);
    const embedInter = async (weight: number) => {
        const bytes = new Uint8Array(interBytes);
        variationWeights.set(bytes, weight);
        return pdf.embedFont(bytes, { subset: true });
    };
    const fonts: CertificateFonts = {
        regular: await embedInter(400),
        medium: await embedInter(500),
        semibold: await embedInter(600),
        bold: await embedInter(700),
        mono: await pdf.embedFont(monoBytes, { subset: true }),
        fallback: null,
    };
    if (needsFallback(input, fonts)) {
        const notoBytes = await readFile(`${FONT_DIRECTORY}NotoSansSC[wght].ttf`);
        variationWeights.set(notoBytes, 400);
        fonts.fallback = await pdf.embedFont(notoBytes, { subset: true });
    }

    let page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    let cursorY = PAGE_HEIGHT - MARGIN;
    const pages = [page];

    const drawRepeatedHeader = (target: PDFPage, currentPage: number) => {
        target.drawRectangle({
            x: MARGIN,
            y: PAGE_HEIGHT - MARGIN - 25,
            width: 25,
            height: 25,
            color: palette.teal,
        });
        drawTextRuns(target, "Z", MARGIN + 8, PAGE_HEIGHT - MARGIN - 18, 12, palette.white, fonts, "bold");
        drawTextRuns(target, "Zep Docx  ·  Certificate of Completion", MARGIN + 35,
            PAGE_HEIGHT - MARGIN - 16, 10, palette.slate, fonts, "medium");
        if (currentPage > 1) {
            drawTextRuns(target, `Revision ${input.revisionNumber}`, PAGE_WIDTH - MARGIN - 90,
                PAGE_HEIGHT - MARGIN - 16, 8, palette.muted, fonts);
        }
        drawRule(target, PAGE_HEIGHT - MARGIN - 34);
    };

    const addPage = () => {
        page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
        pages.push(page);
        cursorY = PAGE_HEIGHT - MARGIN - 46;
        drawRepeatedHeader(page, pages.length);
    };

    const ensureSpace = (height: number) => {
        if (cursorY - height < CONTENT_BOTTOM) addPage();
    };

    const sectionHeading = (title: string, subtitle?: string) => {
        ensureSpace(subtitle ? 46 : 32);
        drawTextRuns(page, title, MARGIN, cursorY - 15, 13, palette.ink, fonts, "semibold");
        cursorY -= 23;
        if (subtitle) {
            drawWrapped(page, subtitle, MARGIN, cursorY, CONTENT_WIDTH, 8.5, 11, palette.muted, fonts);
            cursorY -= 14;
        }
    };

    drawRepeatedHeader(page, 1);
    cursorY -= 66;
    page.drawRectangle({
        x: PAGE_WIDTH - MARGIN - 112,
        y: cursorY - 25,
        width: 112,
        height: 23,
        color: palette.tealPale,
    });
    drawTextRuns(page, "SIGNING COMPLETE", PAGE_WIDTH - MARGIN - 102, cursorY - 17,
        8, palette.teal, fonts);
    drawTextRuns(page, "Certificate of Completion", MARGIN, cursorY - 25, 26, palette.ink, fonts, "bold");
    cursorY -= 38;
    drawTextRuns(page, "Electronic signature audit trail", MARGIN, cursorY - 7, 11, palette.muted, fonts);
    cursorY -= 30;

    const certificateId = displayText(input.certificateId);
    const generatedAt = input.generatedAt ?? new Date().toISOString();
    const headerMeta = [
        ["CERTIFICATE ID", certificateId],
        ["GENERATED", formatUtc(generatedAt)],
    ];
    const metaWidth = (CONTENT_WIDTH - 12) / 2;
    headerMeta.forEach(([label, value], index) => {
        const x = MARGIN + index * (metaWidth + 12);
        page.drawRectangle({
            x,
            y: cursorY - 43,
            width: metaWidth,
            height: 40,
            color: palette.panel,
            borderColor: palette.border,
            borderWidth: 0.6,
        });
        drawTextRuns(page, label, x + 10, cursorY - 14, 7.5, palette.muted, fonts, "medium");
        drawWrapped(page, value, x + 10, cursorY - 19, metaWidth - 20, 8, 10, palette.ink, fonts);
    });
    cursorY -= 55;

    sectionHeading("Document and envelope");
    const requiredCount = input.recipients.filter((recipient) => recipient.role !== "CC").length;
    const completedCount = input.recipients.filter((recipient) =>
        recipient.role !== "CC" && recipient.status === "COMPLETED",
    ).length;
    const documentFields: Array<[string, string, boolean?]> = [
        ["Document title", input.title],
        ["Original filename", input.documentName],
        ["Envelope ID", input.envelopeId, true],
        ["Revision", `${input.revisionNumber} · ${input.revisionId}`, true],
        ["Creator", input.creatorName ?? "Not recorded"],
        ["Creator email", input.creatorEmail ?? "Not recorded"],
        ["Signing workflow", input.signingMode === "SEQUENTIAL" ? "Sequential" : "Parallel"],
        ["Required recipients", `${completedCount} of ${requiredCount} completed`],
        ["Envelope created", formatUtc(input.createdAt)],
        ["Revision sent", formatUtc(input.issuedAt)],
        ["Signing completed", formatUtc(input.completedAt)],
        ["Final PDF generated", formatUtc(input.signedPdfGeneratedAt ?? generatedAt)],
    ];
    const gap = 10;
    const cardWidth = (CONTENT_WIDTH - gap) / 2;
    for (let index = 0; index < documentFields.length; index += 2) {
        const row = [documentFields[index], documentFields[index + 1]].filter(Boolean) as Array<[string, string, boolean?]>;
        const rowHeights = row.map(([, value]) => {
            const lines = wrapText(value, cardWidth - 22, 9.5, fonts).length;
            return Math.max(49, 31 + lines * 11);
        });
        const rowHeight = Math.max(...rowHeights);
        ensureSpace(rowHeight + 8);
        row.forEach(([label, value, technical], column) => {
            const x = MARGIN + column * (cardWidth + gap);
            page.drawRectangle({
                x,
                y: cursorY - rowHeight,
                width: cardWidth,
                height: rowHeight,
                color: palette.panel,
                borderColor: palette.border,
                borderWidth: 0.6,
            });
            drawTextRuns(page, label.toUpperCase(), x + 10, cursorY - 14, 7, palette.muted, fonts, "medium");
            drawWrapped(page, value, x + 10, cursorY - 21, cardWidth - 20,
                technical ? 8 : 9.5, technical ? 10 : 12, palette.ink, fonts);
        });
        cursorY -= rowHeight + 8;
    }

    sectionHeading("Recipient information", "Recipient details reflect the issued revision and submitted records.");
    const consentByName = new Map(input.consents.map((consent) => [consent.recipientName, consent]));
    for (const [index, recipient] of input.recipients.entries()) {
        const consent = consentByName.get(recipient.name);
        const fields: Array<[string, string, boolean?]> = [
            ["Email", recipient.email],
            ["Role · signing order", `${recipient.role}${recipient.signingOrder === undefined ? "" : ` · ${recipient.signingOrder}`}`],
            ["Status", recipient.status.replaceAll("_", " ")],
            ["Document viewed", formatUtc(recipient.viewedAt)],
            ["Signing submitted", formatUtc(recipient.completedAt)],
            ["IP address", recipient.ipAddress ?? "Not recorded"],
            ["Verification method", recipient.authenticationMethod ?? "Not recorded"],
            ["Signature method", recipient.signatureMethods?.join(", ") || "Not recorded"],
        ];
        if (consent) {
            fields.push(["Electronic consent", `${consent.policyVersion} · ${formatUtc(consent.acceptedAt)}`]);
            fields.push(["Consent text SHA-256", consent.consentTextHash, true]);
        }
        const valueWidth = CONTENT_WIDTH - 154;
        const rowHeights = fields.map(([, value, technical]) => {
            const lines = wrapText(value, valueWidth, technical ? 7 : 8.5, fonts).length;
            return Math.max(15, lines * (technical ? 9 : 10));
        });
        const nameLines = wrapText(recipient.name, CONTENT_WIDTH - 136, 10.5, fonts).length;
        const cardHeight = 24 + Math.max(1, nameLines) * 13 + rowHeights.reduce((sum, height) => sum + height, 0) + 10;
        ensureSpace(cardHeight + 9);
        page.drawRectangle({
            x: MARGIN,
            y: cursorY - cardHeight,
            width: CONTENT_WIDTH,
            height: cardHeight,
            color: palette.white,
            borderColor: palette.border,
            borderWidth: 0.7,
        });
        const statusColor = recipient.status === "COMPLETED" ? palette.green
            : recipient.status === "DECLINED" ? palette.red : palette.slate;
        drawWrapped(page, recipient.name, MARGIN + 12, cursorY - 11,
            CONTENT_WIDTH - 144, 10.5, 13, palette.ink, { ...fonts, regular: fonts.semibold });
        drawTextRuns(page, recipient.role.replaceAll("_", " "), MARGIN + 12, cursorY - 16 - nameLines * 13,
            7.5, palette.muted, fonts);
        drawTextRuns(page, recipient.status.replaceAll("_", " "), PAGE_WIDTH - MARGIN - 102,
            cursorY - 19, 8, statusColor, fonts, "medium");
        let rowTop = cursorY - 24 - nameLines * 13;
        fields.forEach(([label, value, technical], rowIndex) => {
            const rowHeight = rowHeights[rowIndex];
            drawTextRuns(page, label, MARGIN + 12, rowTop - (rowHeight > 15 ? 4 : 3),
                7.5, palette.muted, fonts);
            drawWrapped(page, value, MARGIN + 142, rowTop, valueWidth,
                technical ? 7 : 8.5, technical ? 9 : 10, palette.slate, fonts);
            rowTop -= rowHeight;
        });
        cursorY -= cardHeight + 9;
        if (index < input.recipients.length - 1 && cursorY < CONTENT_BOTTOM + 150) addPage();
    }

    sectionHeading("Audit activity", "Chronological events recorded by the signing service. Times are shown in UTC.");
    const timelineX = MARGIN + 10;
    for (const [index, event] of input.auditTimeline.entries()) {
        const description = event.eventType.replaceAll("_", " ").toLowerCase()
            .replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());
        const actor = event.actorName || (event.actorType === "SYSTEM" ? "Signing service" : event.actorType || "Not recorded");
        const details = `${actor} · ${formatUtc(event.createdAt)}${event.ipAddress ? ` · IP ${event.ipAddress}` : ""}`;
        const descriptionLines = wrapText(description, CONTENT_WIDTH - 43, 9, fonts).length;
        const detailLines = wrapText(details, CONTENT_WIDTH - 43, 7.5, fonts).length;
        const rowHeight = Math.max(34, descriptionLines * 11 + detailLines * 9 + 12);
        ensureSpace(rowHeight + 3);
        page.drawCircle({
            x: timelineX,
            y: cursorY - 10,
            size: 3,
            color: palette.teal,
        });
        if (index < input.auditTimeline.length - 1) {
            page.drawLine({
                start: { x: timelineX, y: cursorY - 14 },
                end: { x: timelineX, y: cursorY - rowHeight },
                thickness: 0.7,
                color: palette.border,
            });
        }
        drawWrapped(page, description, timelineX + 14, cursorY - 3,
            CONTENT_WIDTH - 38, 9, 11, palette.ink, { ...fonts, regular: fonts.medium });
        drawWrapped(page, details, timelineX + 14, cursorY - 7 - descriptionLines * 11,
            CONTENT_WIDTH - 38, 7.5, 9, palette.muted, fonts);
        cursorY -= rowHeight;
    }

    sectionHeading("Document integrity", "Checksums identify the exact stored bytes; a checksum alone does not establish signer identity.");
    const integrityFields: Array<[string, string]> = [
        ["Final signed PDF · SHA-256", input.signedPdfChecksum],
        ["Original PDF · SHA-256", input.originalChecksum ?? input.sourceChecksum],
        ["Envelope revision ID", input.revisionId],
        ["Final document ID", input.signedDocumentId ?? "Not recorded"],
        ["Certificate ID", certificateId],
        ["Certificate rendering version", String(input.renderingVersion)],
        ["Certificate generated", formatUtc(generatedAt)],
    ];
    for (const [label, value] of integrityFields) {
        const lines = wrapText(value, CONTENT_WIDTH - 24, 8, fonts).length;
        const boxHeight = 28 + lines * 10;
        ensureSpace(boxHeight + 7);
        page.drawRectangle({
            x: MARGIN,
            y: cursorY - boxHeight,
            width: CONTENT_WIDTH,
            height: boxHeight,
            color: palette.panel,
            borderColor: palette.border,
            borderWidth: 0.6,
        });
        drawTextRuns(page, label.toUpperCase(), MARGIN + 10, cursorY - 13, 7, palette.muted, fonts);
        drawWrapped(page, value, MARGIN + 10, cursorY - 18, CONTENT_WIDTH - 20,
            8, 10, palette.ink, {
                ...fonts,
                regular: fonts.mono,
            });
        cursorY -= boxHeight + 7;
    }

    pages.forEach((target, index) => {
        target.drawLine({
            start: { x: MARGIN, y: 40 },
            end: { x: PAGE_WIDTH - MARGIN, y: 40 },
            thickness: 0.7,
            color: palette.border,
        });
        drawTextRuns(target, "All timestamps UTC · Electronic signature audit record", MARGIN, 25, 7, palette.muted, fonts);
        const pageLabel = `Page ${index + 1} of ${pages.length}`;
        drawTextRuns(target, pageLabel, PAGE_WIDTH - MARGIN - textWidth(pageLabel, 7, fonts),
            25, 7, palette.muted, fonts);
    });

    const bytes = await pdf.save();
    return {
        bytes,
        checksumSha256: createHash("sha256").update(bytes).digest("hex"),
        pageCount: pages.length,
    };
};
