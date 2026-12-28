export const MAX_PDF_BYTES = 25 * 1024 * 1024;

export async function validatePdf(file) {
  if (!file) return "Choose a PDF to upload.";
  if (file.size <= 0) return "The selected file is empty.";
  if (file.size > MAX_PDF_BYTES) return "PDFs must be 25 MB or smaller.";
  if (file.type !== "application/pdf" || !file.name.toLowerCase().endsWith(".pdf")) {
    return "Choose a file with a .pdf extension and PDF file type.";
  }

  const signature = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (signature.length !== 5 || String.fromCharCode(...signature) !== "%PDF-") {
    return "This file does not have a valid PDF signature.";
  }
  return null;
}
