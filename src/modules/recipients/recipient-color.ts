import { z } from "zod";

export const recipientColorSchema = z.number().int().min(0).max(7);

export function recipientColorIndex(id: string): number {
    return Number.parseInt(id.slice(-2), 16) % 8;
}

export function nextRecipientColor(recipients: ReadonlyArray<{ id: string; colorIndex: number | null }>): number {
    const used = new Set(recipients.map(({ id, colorIndex }) => colorIndex ?? recipientColorIndex(id)));
    return [0, 1, 2, 3, 4, 5, 6, 7].find((index) => !used.has(index)) ?? recipients.length % 8;
}
