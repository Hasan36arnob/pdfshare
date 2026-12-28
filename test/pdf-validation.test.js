import test from "node:test";
import assert from "node:assert/strict";
import { MAX_PDF_BYTES, validatePdf } from "../pdf-validation.js";

function fakeFile({ name = "book.pdf", type = "application/pdf", size = 5, signature = "%PDF-" } = {}) {
  return {
    name,
    type,
    size,
    slice: () => ({ arrayBuffer: async () => Uint8Array.from(signature, (char) => char.charCodeAt(0)).buffer }),
  };
}

test("accepts a PDF with the expected extension, MIME type, and signature", async () => {
  assert.equal(await validatePdf(fakeFile()), null);
  assert.equal(await validatePdf(fakeFile({ size: MAX_PDF_BYTES })), null);
});

test("rejects a missing, empty, or oversized file", async () => {
  assert.match(await validatePdf(null), /Choose a PDF/);
  assert.match(await validatePdf(fakeFile({ size: 0 })), /empty/);
  assert.match(await validatePdf(fakeFile({ size: MAX_PDF_BYTES + 1 })), /25 MB/);
});

test("rejects non-PDF types and files without a PDF signature", async () => {
  assert.match(await validatePdf(fakeFile({ name: "book.txt" })), /extension/);
  assert.match(await validatePdf(fakeFile({ type: "text/plain" })), /file type/);
  assert.match(await validatePdf(fakeFile({ signature: "hello" })), /signature/);
});
