# PDFShare

A no-account PDF sharing site built with HTML, CSS, vanilla JavaScript, and Supabase. Each upload receives a permanent, public read-only link. GitHub Pages hosts the frontend; Supabase Storage and Postgres keep files and metadata available independently of the browser and hosting site.

## What it includes

- PDF-only uploads with client-side type, signature, and 25 MB size checks.
- Copyright confirmation and Cloudflare Turnstile verification before the upload service creates a one-time signed upload URL.
- A public Supabase Storage bucket with public read access and no anonymous upload, update, or delete policy.
- A database function that only publishes metadata after checking the matching PDF object and stored size.
- Searchable recent library, shareable document links, in-browser PDF viewer, and download links.
- GitHub Actions deployment to GitHub Pages and a local Node static server.

The browser uses only the Supabase project URL and its public anon/publishable key. Never put the Supabase service-role key or Turnstile secret in frontend files or GitHub repository variables.

## Prerequisites

- A Supabase project and its project URL and public anon/publishable key.
- A Cloudflare Turnstile site and secret key.
- Node.js 20 or newer to run and test locally.
- A GitHub repository for Pages hosting. No build framework or npm dependencies are required.

## Supabase setup

Install the project's local Supabase CLI and authenticate from an interactive terminal. The database password is entered by the CLI and never belongs in chat or source control:

```powershell
npm install
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
npx supabase secrets set TURNSTILE_SECRET_KEY=YOUR_TURNSTILE_SECRET_KEY TURNSTILE_EXPECTED_HOSTNAME=hasan36arnob.github.io
npx supabase functions deploy create-upload
npx supabase functions deploy delete-document
```

The migrations create the public `pdfs` bucket (PDF MIME type, 25 MB limit), the `documents` table, read-only public policies, and the `publish_document` metadata function. The uploader-only deletion migration adds a private token table and service-role-only database functions. Storage writes and deletions are issued only through Edge Functions. `create-upload` verifies Turnstile before issuing an upload URL and a one-time deletion key. The key is returned only to the uploading browser; only its SHA-256 hash is stored server-side. The Edge Functions use Supabase's server-managed `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` environment values; do not set or expose the service-role key in the site.

Add your production website hostname to the Turnstile widget's allowed hostnames. For local testing, add the local hostname to the widget or create a separate development widget and use its site/secret keys. Cloudflare's documented dummy keys may be used for local development only and must never be deployed.
`TURNSTILE_EXPECTED_HOSTNAME` must exactly match the hostname visitors use, without a scheme or path. The default Pages hostname is `hasan36arnob.github.io`.

## Local setup

Run `npm install`. Copy `.env.example` to `.env` and set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `TURNSTILE_SITE_KEY`. Keep `TURNSTILE_SECRET_KEY` and `TURNSTILE_EXPECTED_HOSTNAME` server-side (they are consumed by `supabase secrets set`, not the browser config generator).

```powershell
npm run configure
npm test
npm start
```

Visit `http://127.0.0.1:4173`. Configure the Supabase migration and Edge Function first to enable real uploads. `config.js` is generated locally and ignored by Git.

## GitHub Pages deployment

Push this project to a GitHub repository's `main` branch, then in **Settings → Pages**, select **GitHub Actions** as the build and deployment source. Add these repository **Actions variables**:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY` (public key only)
- `TURNSTILE_SITE_KEY`

The included workflow runs `npm test`, creates the browser-safe `config.js`, and publishes the static site. Without the three variables it publishes a setup preview with uploads disabled; set all three to enable the library and upload flow. Configure the matching Turnstile secret with `supabase secrets set TURNSTILE_SECRET_KEY=...` for the Supabase project.

## Security and operational notes

- Anonymous visitors can list/read shared PDFs and publish no metadata except a row backed by a matching uploaded object. They cannot directly insert, alter, or delete metadata or storage objects.
- Uploader-only deletion is authorized by a high-entropy secret held in that browser's local storage; the database stores only its hash in a private schema. Delete requests are verified server-side, and public visitors cannot access the token table or deletion functions.
- Deletion access is tied to the browser used for upload. Clearing that browser's site data or switching devices loses the deletion key; there is no recovery flow, and the public share link remains read-only.
- Only PDFs uploaded after uploader-only deletion was deployed have deletion keys. Older uploads have no owner token and do not show a Delete button.
- Turnstile is checked by the Edge Function before it issues a signed upload URL. Supabase bucket limits enforce accepted MIME type and maximum object size.
- Client-side PDF signature checks improve feedback but are not a full malware scanner or a cryptographic proof that a document is safe. Only share files you have rights to distribute; avoid uploading sensitive or confidential documents.
- Anonymous uploads and share links are public. Uploaders can permanently delete their own PDFs from the browser used for upload; there is no user identity or abuse-report workflow. Configure Turnstile and monitor Supabase usage before sharing the site widely.
- GitHub Pages and this repository do not receive or host the PDFs.

## Tests

Run `npm test` for focused checks of valid PDFs, size/type rejection, and invalid PDF signatures. End-to-end cloud upload, persistent storage, sharing, and viewing require a configured Supabase project and Turnstile credentials.
