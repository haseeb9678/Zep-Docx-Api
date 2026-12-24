// Local synthetic-content benchmark. No database or AWS calls are made.
// DATABASE_URL must identify a disposable loopback test database for environment validation.
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import { Readable } from "node:stream";
import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ storage: { headObject: vi.fn(), getObjectStream: vi.fn(), copyObject: vi.fn(), deleteObject: vi.fn() },
    find: vi.fn(), transaction: vi.fn() }));
vi.mock("../src/infrastructure/storage/storage.service.js", () => ({ getStorageProvider: () => mocks.storage }));
vi.mock("../src/modules/files/file.repository.js", () => ({ fileRepository: { findOwnedAsset: mocks.find } }));
vi.mock("../src/infrastructure/database/prisma.js", () => ({ prisma: { $transaction: mocks.transaction } }));
import { fileService } from "../src/modules/files/file.service.js";

function fixture(size: number) {
    let length = size - 500;
    let prefix = "", suffix = "";
    for (let pass = 0; pass < 5; pass++) {
        prefix = "%PDF-1.7\n";
        const offsets = [0];
        for (const object of ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>", `<< /Length ${length} >>\nstream`]) {
            offsets.push(Buffer.byteLength(prefix));
            prefix += `${offsets.length - 1} 0 obj\n${object}\n`;
            if (offsets.length < 5) prefix += "endobj\n";
        }
        const xref = Buffer.byteLength(prefix) + length + Buffer.byteLength("\nendstream\nendobj\n");
        suffix = "\nendstream\nendobj\nxref\n0 5\n0000000000 65535 f \n" + offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("") +
            `trailer\n<< /Root 1 0 R /Size 5 >>\nstartxref\n${xref}\n%%EOF\n`;
        length = size - Buffer.byteLength(prefix) - Buffer.byteLength(suffix);
    }
    const chunk = Buffer.alloc(64 * 1024, 32);
    function* chunks() {
        yield Buffer.from(prefix);
        for (let left = length; left > 0; left -= chunk.length) yield chunk.subarray(0, Math.min(left, chunk.length));
        yield Buffer.from(suffix);
    }
    const hash = createHash("sha256");
    for (const bytes of chunks()) hash.update(bytes);
    return { stream: () => Readable.from(chunks()), checksum: hash.digest("hex") };
}

it("measures local verification of 1, 10, 25, 45, 75 and 100 MiB PDFs", async () => {
    const results = [];
    for (const mib of [1, 10, 25, 45, 75, 100]) {
        const size = mib * 1024 * 1024, pdf = fixture(size);
        const asset = { id: "82c3d20e-f51f-4565-8529-6da4c145bc47", ownerId: "15bd59b8-e132-4636-9558-1fa893b14044", provider: "AWS_S3", bucket: "mock",
            objectKey: "assets/users/owner/id/file.pdf", temporaryObjectKey: "temporary/upload", purpose: "SOURCE_PDF", mimeType: "application/pdf",
            sizeBytes: BigInt(size), status: "UPLOADED", createdAt: new Date(), updatedAt: new Date(), originalFilename: "synthetic.pdf" };
        mocks.find.mockResolvedValue(asset);
        mocks.transaction.mockImplementation(async fn => fn({ outboxEvent: { updateMany: async () => ({ count: 1 }) },
            fileAsset: { updateMany: async () => ({ count: 1 }), findFirstOrThrow: async () => ({ ...asset, status: "READY", checksum: pdf.checksum }) },
            auditEvent: { create: async () => ({}) } }));
        mocks.storage.headObject.mockResolvedValue({ contentLength: size, checksumType: "FULL_OBJECT", checksumSha256: Buffer.from(pdf.checksum, "hex").toString("base64") });
        mocks.storage.getObjectStream.mockImplementation(async () => ({ contentLength: size, stream: pdf.stream() }));
        mocks.storage.getObjectStream.mockClear();
        const started = performance.now();
        const ready = await fileService.verifyUpload(asset.ownerId, asset.id, asset.id, "benchmark", "v1", '"etag"');
        results.push({ mib, localVerificationMs: Math.round(performance.now() - started), sourceGetCount: mocks.storage.getObjectStream.mock.calls.length,
            networkBytesSimulated: size, processPeakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024) });
        expect(ready.status).toBe("READY");
    }
    mkdirSync("artifacts/pdf-upload", { recursive: true });
    writeFileSync("artifacts/pdf-upload/local-benchmark.json", JSON.stringify({ measuredAt: new Date().toISOString(), node: process.version,
        scope: "Local generated one-page PDFs with uncompressed whitespace content. Real hashing, bounded stream read and PDF parsing; mocked AWS and database. RSS is cumulative process high-water, not Lambda peak. No live latency or throughput measured.", results }, null, 2));
    console.table(results);
}, 120_000);
