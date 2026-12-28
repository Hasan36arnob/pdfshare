import { validatePdf } from "./pdf-validation.js";

const config = window.PDFSHARE_CONFIG ?? {};
const configured = Boolean(config.supabaseUrl && config.supabaseAnonKey);
const MAX_TITLE_LENGTH = 120;
const OWNED_DOCUMENTS_STORAGE_KEY = "pdfshare.owned-documents.v1";
const DOCUMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DELETE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const client = configured && window.supabase?.createClient
  ? window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey)
  : null;

const form = document.querySelector("#upload-form");
const fileInput = document.querySelector("#pdf-file");
const titleInput = document.querySelector("#pdf-title");
const uploadButton = document.querySelector("#upload-button");
const copyrightCheck = document.querySelector("#copyright-check");
const message = document.querySelector("#form-message");
const selectedFileLabel = document.querySelector("#selected-file");
const dropZone = document.querySelector("#drop-zone");
const searchInput = document.querySelector("#search-input");
const documentList = document.querySelector("#document-list");
const libraryFooter = document.querySelector("#library-footer");
const progressWrap = document.querySelector("#progress-wrap");
const progressBar = document.querySelector("#progress-bar");
const progressLabel = document.querySelector("#progress-label");
const progressPercent = document.querySelector("#progress-percent");
const configNotice = document.querySelector("#config-notice");
const documents = [];
let turnstileWidgetId;
let captchaToken = "";
let isUploading = false;
let turnstileAttempts = 0;

function setMessage(text, success = false) {
  message.textContent = text;
  message.classList.toggle("success", success);
}

function readOwnedDocuments() {
  const serialized = window.localStorage.getItem(OWNED_DOCUMENTS_STORAGE_KEY);
  if (!serialized) return Object.create(null);

  const parsed = JSON.parse(serialized);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Saved PDF deletion access is invalid.");
  }

  const ownedDocuments = Object.create(null);
  for (const [id, token] of Object.entries(parsed)) {
    if (!DOCUMENT_ID_PATTERN.test(id) || typeof token !== "string" || !DELETE_TOKEN_PATTERN.test(token)) {
      throw new Error("Saved PDF deletion access is invalid.");
    }
    ownedDocuments[id] = token;
  }
  return ownedDocuments;
}

function saveOwnedDocuments(ownedDocuments) {
  window.localStorage.setItem(OWNED_DOCUMENTS_STORAGE_KEY, JSON.stringify(ownedDocuments));
}

function setProgress(percent, label) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  progressWrap.hidden = false;
  progressBar.style.width = `${value}%`;
  progressPercent.textContent = `${value}%`;
  progressLabel.textContent = label;
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function shareUrl(id) {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("id", id);
  return url.toString();
}

function pdfUrl(id, downloadName) {
  const result = client.storage.from("pdfs").getPublicUrl(`${id}.pdf`).data.publicUrl;
  const url = new URL(result);
  if (downloadName) url.searchParams.set("download", downloadName);
  return url.toString();
}

function makeDocumentRow(record, deleteToken) {
  const row = document.createElement("article");
  row.className = "document-row";

  const main = document.createElement("div");
  main.className = "document-main";
  const icon = document.createElement("span");
  icon.className = "pdf-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><path d="M7 3.75h6.5l4.75 4.75v11.75H7a1.5 1.5 0 0 1-1.5-1.5v-13A2 2 0 0 1 7.5 3.75Z" stroke="currentColor" stroke-width="1.5"/><path d="M13 4v5h5M8.5 14.5h8M8.5 17h6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  const text = document.createElement("div");
  text.style.minWidth = "0";
  const title = document.createElement("div");
  title.className = "document-title";
  title.textContent = record.title;
  const filename = document.createElement("div");
  filename.className = "document-name";
  filename.textContent = record.file_name;
  text.append(title, filename);
  main.append(icon, text);

  const date = document.createElement("div");
  date.className = "document-date";
  date.textContent = formatDate(record.created_at);
  const size = document.createElement("div");
  size.className = "document-size";
  size.textContent = formatBytes(record.file_size);

  const actions = document.createElement("div");
  actions.className = "document-actions";
  const viewLink = document.createElement("a");
  viewLink.className = "view-link";
  viewLink.href = shareUrl(record.id);
  viewLink.textContent = "View";
  const downloadLink = document.createElement("a");
  downloadLink.href = pdfUrl(record.id, record.file_name);
  downloadLink.target = "_blank";
  downloadLink.rel = "noopener";
  downloadLink.textContent = "Download";
  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "copy-button";
  copyButton.textContent = "Copy link";
  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(shareUrl(record.id));
      copyButton.textContent = "Copied";
      window.setTimeout(() => { copyButton.textContent = "Copy link"; }, 1600);
    } catch {
      setMessage("Could not copy the link. Open the document and copy its address.", false);
    }
  });
  actions.append(viewLink, downloadLink, copyButton);
  if (deleteToken) {
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "delete-button";
    deleteButton.textContent = "Delete";
    deleteButton.setAttribute("aria-label", `Delete ${record.title}`);
    deleteButton.addEventListener("click", async () => {
      if (!window.confirm(`Permanently delete "${record.title}"? Its public share link will stop working.`)) return;
      deleteButton.disabled = true;
      try {
        const { error } = await client.functions.invoke("delete-document", {
          body: { id: record.id, deleteToken },
        });
        if (error) throw new Error("Could not delete this PDF. Please try again.");

        const index = documents.findIndex((item) => item.id === record.id);
        if (index >= 0) documents.splice(index, 1);
        let accessRemoved = true;
        try {
          const ownedDocuments = readOwnedDocuments();
          delete ownedDocuments[record.id];
          saveOwnedDocuments(ownedDocuments);
        } catch (error) {
          accessRemoved = false;
          console.error("The PDF was deleted but its local deletion key could not be cleared:", error);
        }
        renderDocuments();
        setMessage(
          accessRemoved
            ? "PDF deleted. Its public share link no longer works."
            : "PDF deleted, but this browser could not clear its saved deletion key.",
          accessRemoved,
        );
      } catch (error) {
        console.error("PDF deletion failed:", error);
        setMessage(error instanceof Error ? error.message : "Could not delete this PDF.");
        deleteButton.disabled = false;
      }
    });
    actions.append(deleteButton);
  }
  row.append(main, date, size, actions);
  return row;
}

function renderDocuments() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  const filtered = documents.filter((item) => item.title.toLocaleLowerCase().includes(query));
  let ownedDocuments = Object.create(null);
  try {
    ownedDocuments = readOwnedDocuments();
  } catch (error) {
    console.error("Could not read private PDF deletion access:", error);
    setMessage("Saved delete access could not be read. Keep this browser's storage enabled to manage your uploads.");
  }
  documentList.replaceChildren();
  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const title = document.createElement("strong");
    const detail = document.createElement("span");
    if (documents.length && query) {
      title.textContent = "No titles match that search.";
      detail.textContent = "Try another search.";
    } else {
      title.textContent = "No PDFs shared yet.";
      detail.textContent = "Be the first to add something to the shelf.";
    }
    empty.append(title, detail);
    documentList.append(empty);
  } else {
    for (const document of filtered) {
      documentList.append(makeDocumentRow(document, ownedDocuments[document.id]));
    }
  }
  libraryFooter.textContent = `${filtered.length} ${filtered.length === 1 ? "document" : "documents"} shown`;
}

function showPdf(record) {
  const section = document.querySelector("#viewer-section");
  const title = document.querySelector("#viewer-title");
  const meta = document.querySelector("#viewer-meta");
  const frame = document.querySelector("#pdf-viewer");
  const download = document.querySelector("#viewer-download");
  title.textContent = record.title;
  meta.textContent = `${record.file_name} · ${formatBytes(record.file_size)} · Shared ${formatDate(record.created_at)}`;
  frame.src = pdfUrl(record.id);
  download.href = pdfUrl(record.id, record.file_name);
  section.hidden = false;
  section.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function loadDocuments() {
  if (!client) {
    documentList.replaceChildren();
    const state = document.createElement("div");
    state.className = "empty-state";
    const title = document.createElement("strong");
    title.textContent = "Connect a Supabase project to open the library.";
    const detail = document.createElement("span");
    detail.textContent = "See the README for setup instructions.";
    state.append(title, detail);
    documentList.append(state);
    libraryFooter.textContent = "";
    return;
  }

  documentList.innerHTML = '<div class="loading-state"><span class="loading-spinner"></span>Finding something good to read…</div>';
  const { data, error } = await client
    .from("documents")
    .select("id,title,file_name,file_size,created_at")
    .order("created_at", { ascending: false })
    .limit(40);
  if (error) {
    documentList.innerHTML = '<div class="error-state">The library could not be loaded. Please try again later.</div>';
    console.error("Could not load the PDF library:", error.message);
    return;
  }

  documents.splice(0, documents.length, ...(data ?? []));
  renderDocuments();
  const requestedId = new URLSearchParams(window.location.search).get("id");
  if (requestedId) await loadSharedDocument(requestedId);
}

async function loadSharedDocument(id) {
  const section = document.querySelector("#viewer-section");
  const title = document.querySelector("#viewer-title");
  const meta = document.querySelector("#viewer-meta");
  if (!DOCUMENT_ID_PATTERN.test(id)) {
    title.textContent = "That share link is not valid.";
    meta.textContent = "Check that the URL is complete and try again.";
    section.hidden = false;
    return;
  }
  const { data, error } = await client
    .from("documents")
    .select("id,title,file_name,file_size,created_at")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) {
    title.textContent = "This PDF could not be found.";
    meta.textContent = "The link may be incorrect, or the document may no longer be available.";
    section.hidden = false;
    return;
  }
  showPdf(data);
}

function updateUploadAvailability() {
  uploadButton.disabled = !client || isUploading || !fileInput.files.length || !copyrightCheck.checked;
}

function setSelectedFile(file) {
  if (!file) {
    selectedFileLabel.hidden = true;
    selectedFileLabel.textContent = "";
    updateUploadAvailability();
    return;
  }
  selectedFileLabel.textContent = `${file.name} · ${formatBytes(file.size)}`;
  selectedFileLabel.hidden = false;
  setMessage("");
  updateUploadAvailability();
}

function renderTurnstile() {
  if (!client || !config.turnstileSiteKey) return;
  if (!window.turnstile) {
    turnstileAttempts += 1;
    if (turnstileAttempts < 25) window.setTimeout(renderTurnstile, 200);
    else setMessage("Spam protection did not load. Check your connection and refresh the page.");
    return;
  }
  turnstileWidgetId = window.turnstile.render("#turnstile-container", {
    sitekey: config.turnstileSiteKey,
    callback: (token) => { captchaToken = token; },
    "expired-callback": () => {
      captchaToken = "";
      setMessage("The spam-protection check expired. Refresh the page before uploading.");
    },
    "error-callback": () => {
      captchaToken = "";
      setMessage("Spam protection could not be completed. Check your connection and refresh the page.");
    },
  });
}

function uploadWithProgress(signedUrl, file) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", signedUrl);
    request.setRequestHeader("Content-Type", "application/pdf");
    request.setRequestHeader("x-upsert", "false");
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) setProgress(event.loaded / event.total * 88, "Uploading PDF…");
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new Error("The PDF could not be stored. Please try again."));
    });
    request.addEventListener("error", () => reject(new Error("The upload was interrupted. Check your connection and try again.")));
    request.addEventListener("abort", () => reject(new Error("The upload was cancelled.")));
    request.send(file);
  });
}

function getSignedUploadUrl(data) {
  if (data.signedUrl) {
    if (/^https?:\/\//i.test(data.signedUrl)) return data.signedUrl;
    return `${config.supabaseUrl.replace(/\/$/, "")}/storage/v1${data.signedUrl}`;
  }
  if (data.path && data.token) {
    const url = new URL(`${config.supabaseUrl.replace(/\/$/, "")}/storage/v1/object/upload/sign/pdfs/${data.path}`);
    url.searchParams.set("token", data.token);
    return url.toString();
  }
  throw new Error("The upload service returned an invalid upload link.");
}

async function handleUpload(event) {
  event.preventDefault();
  if (isUploading) return;
  setMessage("");
  progressWrap.hidden = true;
  const file = fileInput.files[0];
  const validationMessage = await validatePdf(file);
  if (validationMessage) {
    setMessage(validationMessage);
    return;
  }
  if (!copyrightCheck.checked) {
    setMessage("Confirm that you have permission to share this document.");
    return;
  }
  if (!client) {
    setMessage("Uploads are not configured yet. Add Supabase settings and reload this page.");
    return;
  }
  if (!config.turnstileSiteKey || !captchaToken) {
    setMessage("Complete the spam-protection check before uploading.");
    return;
  }

  isUploading = true;
  updateUploadAvailability();
  try {
    const title = titleInput.value.trim() || file.name.replace(/\.pdf$/i, "").trim();
    if (!title || title.length > MAX_TITLE_LENGTH) throw new Error("Titles must be between 1 and 120 characters.");
    setProgress(0, "Checking upload…");
    const { data, error } = await client.functions.invoke("create-upload", {
      body: { turnstileToken: captchaToken, fileSize: file.size, fileType: file.type },
    });
    captchaToken = "";
    if (error) throw new Error("The upload could not be authorized. Refresh the spam check and try again.");
    if (!data?.id || !DOCUMENT_ID_PATTERN.test(data.id)
      || typeof data.deleteToken !== "string" || !DELETE_TOKEN_PATTERN.test(data.deleteToken)) {
      throw new Error("The upload service returned an invalid response.");
    }

    const ownedDocuments = readOwnedDocuments();
    ownedDocuments[data.id] = data.deleteToken;
    saveOwnedDocuments(ownedDocuments);

    await uploadWithProgress(getSignedUploadUrl(data), file);
    setProgress(90, "Saving document details…");
    const { error: saveError } = await client.rpc("publish_document", {
      p_id: data.id,
      p_title: title,
      p_file_name: file.name,
      p_file_size: file.size,
    });
    if (saveError) {
      console.error("Could not save PDF metadata:", saveError.message);
      throw new Error("The PDF uploaded, but its details could not be saved. Contact the site owner before retrying.");
    }
    setProgress(100, "Upload complete");
    setMessage("Your PDF is ready to share. Delete access is saved in this browser.", true);
    form.reset();
    selectedFileLabel.hidden = true;
    titleInput.value = "";
    if (turnstileWidgetId !== undefined && window.turnstile) window.turnstile.reset(turnstileWidgetId);
    await loadDocuments();
    document.querySelector("#library").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    setMessage(error instanceof Error ? error.message : "The PDF could not be uploaded.");
    console.error("PDF upload failed:", error);
  } finally {
    isUploading = false;
    updateUploadAvailability();
  }
}

searchInput.addEventListener("input", renderDocuments);
fileInput.addEventListener("change", () => setSelectedFile(fileInput.files[0]));
copyrightCheck.addEventListener("change", updateUploadAvailability);
form.addEventListener("submit", handleUpload);
dropZone.addEventListener("dragover", (event) => { event.preventDefault(); dropZone.classList.add("drag-over"); });
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));
dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropZone.classList.remove("drag-over");
  const file = event.dataTransfer?.files[0];
  if (!file) return;
  const transfer = new DataTransfer();
  transfer.items.add(file);
  fileInput.files = transfer.files;
  setSelectedFile(file);
});
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchInput.focus();
  }
});

if (!configured) {
  configNotice.hidden = false;
  configNotice.textContent = "PDFShare is ready, but its Supabase project has not been configured. Follow the setup steps in README.md to enable persistent uploads and the public library.";
}
if (configured && !config.turnstileSiteKey) {
  configNotice.hidden = false;
  configNotice.textContent = "Uploads are disabled until a Cloudflare Turnstile site key is configured. This site uses CAPTCHA verification to protect public uploads.";
}
if (!window.supabase?.createClient && configured) {
  configNotice.hidden = false;
  configNotice.textContent = "The Supabase client library did not load. Check your connection and refresh the page.";
}

searchInput.value = "";
renderTurnstile();
loadDocuments();
