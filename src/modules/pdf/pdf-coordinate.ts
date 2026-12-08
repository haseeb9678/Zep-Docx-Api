import { PDFPage } from "pdf-lib";

export interface NormalizedFieldBounds {
    pageNumber: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

export const normalizedToPdfBounds = (
    page: PDFPage,
    field: NormalizedFieldBounds
): { x: number; y: number; width: number; height: number } => {
    if (field.pageNumber < 1) throw new Error("Invalid field page number");
    if (
        field.x < 0 ||
        field.y < 0 ||
        field.width <= 0 ||
        field.height <= 0 ||
        field.x + field.width > 1 ||
        field.y + field.height > 1
    ) {
        throw new Error("Field bounds exceed normalized page");
    }
    const rotation = page.getRotation().angle;
    if (rotation !== 0) {
        throw new Error(`Unsupported PDF page rotation: ${rotation}`);
    }
    const box = page.getCropBox();
    const width = box.width;
    const height = box.height;
    return {
        x: box.x + field.x * width,
        y: box.y + (1 - field.y - field.height) * height,
        width: field.width * width,
        height: field.height * height,
    };
};
