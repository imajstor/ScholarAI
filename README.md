# ScholarGraph

Private academic literature discovery, PDF indexing, AI summarization, and ego-network citation knowledge graph application.

## Key Features

- **Mandatory Authentication & Private Workspace**: Requires Google Sign-In via Firebase Auth before accessing the app. No predefined demo database is loaded — each account starts with a clean `Unfiled / Inbox` workspace synced to Cloud Firestore.
- **Multi-Source Search & Import**: Search OpenAlex, Crossref, Europe PMC, and optional Semantic Scholar/Scopus/WoS connectors. Import papers via DOI enrichment, BibTeX, or PDF upload with 3-source autofill (AI extraction from PDF, DOI lookup, or OpenAlex match picker) and full manual metadata editing.
- **Automatic PDF Attachment & Full-Text Indexing**: Open-access PDFs are automatically downloaded when available (and any PDF downloaded from the web is automatically saved to your local database) alongside searchable plain text extracted from the PDF. PDF badges appear **gray** when an external PDF link is available and **green** once attached locally.
- **AI Summaries & Batch Processing**: Generate structured literature briefs per paper or run a batch **Scan & Summarize by AI** pass in **Settings** for every paper missing a summary (with progress tracking, Stop button, and rate-limit protection).
- **Reports**: Export **Reading Notes Report** and **Summary Report** (By Paper or By Topic) in HTML, Markdown, plain text, or CSV.
- **Focused Ego-Network Knowledge Graph**: Interactive D3 citation graph centered on a single selected paper, showing connected nodes up to `n` hops away (`1`–`6`, default `3`).
- **Complete Database Export & Import (.zip)**: Export and import the entire database as a single `.zip` archive from **Settings** (`database.json`, `pdf_texts.json`, and optionally binary PDFs in `pdfs/`). Importing restores IndexedDB and syncs metadata to Firestore when signed in. Legacy JSON backups are also accepted.

## Tech Stack

- **Frontend**: React 19, Vite 8, Tailwind CSS v4, TypeScript, D3, JSZip, Lucide Icons
- **Backend**: Express (`server.ts`) with Vite middleware in development
- **AI**: Server-side `@google/genai` Interactions API (`/api/ai/*`)
- **Storage & Auth**: Firebase Authentication & Cloud Firestore + browser IndexedDB (`scholargraph-db` v2)

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy environment variable placeholders:
   ```bash
   cp .env.example .env
   ```
3. Configure environment variables in `.env`:
   - `GEMINI_API_KEY`: Server-side Gemini API key (required for AI summarization, categorization, notes synthesis, reference extraction, and PDF text extraction).
   - `APP_URL`: Optional public URL where the app is served (defaults to `http://localhost:3000`).
4. Start the development server:
   ```bash
   npm run dev
   ```
   The app runs on `http://localhost:3000`.

## Firebase Configuration

Client Firebase config is read from `firebase-applet-config.json`, and Firestore security rules live in `firestore.rules`. When deploying to your own Firebase project:

1. Enable **Google** sign-in under Firebase Authentication.
2. Create a Cloud Firestore database and deploy `firestore.rules`.
3. Add your production domain to Firebase Authentication → Authorized domains.

> Note: Large binary PDF blobs and extracted plain texts remain strictly inside browser IndexedDB to stay well below Firestore's 1 MB document limit.

## Available Scripts

- `npm run dev` — Start Express + Vite dev server via `tsx server.ts`
- `npm run build` — Build frontend production bundle into `dist/`
- `npm start` — Run server entry point (`node server.ts`; requires Node 22+ with TypeScript stripping or `npx tsx server.ts`)
- `npm run lint` — Type-check with `tsc --noEmit`
- `npx tsx --test src/utils/academicUtils.test.ts` — Run unit tests

## License

Private repository — add your preferred license before publishing publicly.
