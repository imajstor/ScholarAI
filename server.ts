import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const distDir = path.resolve(__dirname, 'dist');
const hasBuiltDist = fs.existsSync(path.join(distDir, 'index.html'));
const isProduction =
  process.env.NODE_ENV === 'production' ||
  (hasBuiltDist && process.env.NODE_ENV !== 'development' && process.env.DISABLE_HMR !== 'true');

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const FREE_TIER_TEXT_MODELS = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    msg.includes('429') ||
    /rate limit|quota exceeded|resource_exhausted|too many requests/i.test(msg)
  );
}

function extractRetryHint(message: string): string | null {
  const match = message.match(/retry in\s+([0-9a-z\s.]+?)(?:\s+or\s+upgrade|\.|$)/i);
  return match ? match[1].trim() : null;
}

interface InteractionRequestBase {
  system_instruction?: string;
  input: unknown;
  store?: boolean;
  generation_config?: { thinking_level?: 'minimal' | 'low' | 'medium' | 'high' };
  response_format?: Record<string, unknown>;
}

async function runInteractionWithFallback(
  ai: GoogleGenAI,
  params: InteractionRequestBase,
  preferredModels: readonly string[] = FREE_TIER_TEXT_MODELS
): Promise<{ outputText: string; modelUsed: string }> {
  let lastError: unknown;
  for (let i = 0; i < preferredModels.length; i++) {
    const model = preferredModels[i];
    try {
      const interaction = await ai.interactions.create({
        ...params,
        model,
      } as Parameters<GoogleGenAI['interactions']['create']>[0]);
      const rawText = (interaction as { output_text?: string }).output_text?.trim() || '';
      return { outputText: rawText, modelUsed: model };
    } catch (err: unknown) {
      lastError = err;
      const canFallback = isRateLimitError(err) && i < preferredModels.length - 1;
      if (canFallback) {
        console.warn(
          `Gemini model ${model} hit rate limit; retrying with ${preferredModels[i + 1]}.`
        );
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

function isMalformedMediaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /unable to process input|empty, corrupted, or malformed|invalid argument.*pdf|document.*corrupt/i.test(
    msg
  );
}

function isValidPdfBuffer(buffer: Buffer): boolean {
  if (!buffer || buffer.byteLength < 100) return false;
  const limit = Math.min(buffer.byteLength, 1024);
  for (let i = 0; i <= limit - 5; i++) {
    if (
      buffer[i] === 0x25 && // %
      buffer[i + 1] === 0x50 && // P
      buffer[i + 2] === 0x44 && // D
      buffer[i + 3] === 0x46 && // F
      buffer[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

function looksLikeHtmlOrXml(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  return (
    head.startsWith('<!doctype') ||
    head.startsWith('<html') ||
    head.startsWith('<?xml') ||
    head.startsWith('{')
  );
}

function validateAndCleanPdfBase64(
  raw: string
): { ok: true; base64: string; bytes: Buffer } | { ok: false; error: string } {
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  const cleaned = (
    trimmed.startsWith('data:') && commaIdx !== -1 ? trimmed.slice(commaIdx + 1) : trimmed
  ).replace(/\s+/g, '');

  if (!cleaned) {
    return { ok: false, error: 'The PDF data is empty.' };
  }

  let bytes: Buffer;
  try {
    bytes = Buffer.from(cleaned, 'base64');
  } catch {
    return { ok: false, error: 'The PDF data is not valid base64.' };
  }

  if (bytes.byteLength < 100) {
    return {
      ok: false,
      error: 'The PDF file appears empty or truncated (smaller than 100 bytes).',
    };
  }

  if (!isValidPdfBuffer(bytes)) {
    return {
      ok: false,
      error: looksLikeHtmlOrXml(bytes)
        ? 'The downloaded or selected file is a web page / error response rather than a valid PDF document (the publisher may have blocked direct download).'
        : 'The selected file is not a valid PDF document (missing %PDF header) or may be corrupted.',
    };
  }

  return { ok: true, base64: bytes.toString('base64'), bytes };
}

function respondWithGeminiError(
  res: express.Response,
  err: unknown,
  label: string,
  fallbackMessage: string
) {
  const message = err instanceof Error ? err.message : fallbackMessage;
  if (isRateLimitError(err)) {
    const retryAfter = extractRetryHint(message);
    console.warn(`${label} rate limit (429):`, retryAfter ? `retry in ${retryAfter}` : 'quota reached');
    return res.status(429).json({
      code: 'RATE_LIMIT',
      retryAfter: retryAfter || undefined,
      error: retryAfter
        ? `Daily Gemini free-tier quota has been reached for available models. Please retry in ${retryAfter}, or upgrade your API tier at https://aistudio.google.com/rate-limit.`
        : 'Daily Gemini free-tier quota has been reached. Please retry later or upgrade your API tier at https://aistudio.google.com/rate-limit.',
    });
  }
  if (isMalformedMediaError(err)) {
    console.warn(`${label} rejected malformed/unreadable PDF input:`, message);
    return res.status(422).json({
      code: 'INVALID_PDF',
      error:
        'The PDF file could not be processed because it is empty, corrupted, password-protected, or malformed. Try re-uploading a valid PDF.',
    });
  }
  const status = /\b400\b/.test(message) ? 400 : 500;
  console.error(`${label} error:`, message);
  return res.status(status).json({ error: message });
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function startServer() {
  const app = express();
  const allowedOrigins = new Set(
    String(process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin.replace(/\/+$/, ''))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  app.use(express.json({ limit: '18mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
    });
  });

  // Server-side Gemini structured JSON paper summarization (abstract / text / PDF base64)
  app.post('/api/ai/summarize', async (req, res) => {
    try {
      const ai = getGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable live AI summarization.',
        });
      }

      const {
        title,
        authors,
        year,
        venue,
        abstract,
        fullText,
        pdfBase64,
        pdfMimeType,
      } = req.body ?? {};

      let validatedPdfBase64: string | null = null;
      if (typeof pdfBase64 === 'string' && pdfBase64.trim()) {
        const checked = validateAndCleanPdfBase64(pdfBase64);
        if (checked.ok) {
          validatedPdfBase64 = checked.base64;
        } else {
          console.warn('Summarize skipped invalid PDF attachment:', checked.error);
        }
      }

      if (!title && !abstract && !fullText && !validatedPdfBase64) {
        return res.status(400).json({
          error: 'Provide at least a paper title, abstract, text excerpt, or valid PDF file.',
        });
      }

      const promptLines = [
        'Analyze this scholarly publication carefully and extract a structured academic research brief.',
        `Title: ${String(title || 'Untitled Paper')}`,
        authors ? `Authors: ${String(authors)}` : '',
        year ? `Year: ${String(year)}` : '',
        venue ? `Venue: ${String(venue)}` : '',
        abstract ? `Abstract:\n${String(abstract).slice(0, 8000)}` : '',
        fullText ? `Additional Text / Excerpt:\n${String(fullText).slice(0, 24000)}` : '',
        'Only extract citations explicitly mentioned or clearly established in the provided text. Do not fabricate DOIs.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const inputContent = validatedPdfBase64
        ? [
            {
              type: 'document' as const,
              mime_type: String(pdfMimeType || 'application/pdf'),
              data: validatedPdfBase64,
            },
            {
              type: 'text' as const,
              text: promptLines,
            },
          ]
        : promptLines;

      const { outputText: rawText, modelUsed } = await runInteractionWithFallback(ai, {
        system_instruction:
          'You are an academic research analyst. Produce rigorous, concise, strictly factual structured JSON summaries of peer-reviewed papers and preprints. For tldr write exactly 3 crisp sentences. For keyFindings provide 3 to 5 bullet-ready statements.',
        input: inputContent,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              tldr: {
                type: 'string',
                description: 'Exactly 3 concise academic sentences summarizing the paper.',
              },
              researchProblem: {
                type: 'string',
                description: 'Core research problem, gap, or hypothesis addressed.',
              },
              methodology: {
                type: 'string',
                description: 'Study design, architecture, datasets, or experimental setup.',
              },
              keyFindings: {
                type: 'array',
                items: { type: 'string' },
                description: '3 to 5 concise empirical or theoretical findings.',
              },
              limitationsAndFutureWork: {
                type: 'string',
                description: 'Stated limitations, threats to validity, and future directions.',
              },
              extractedCitations: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    authors: {
                      type: 'array',
                      items: { type: 'string' },
                    },
                    year: { type: 'integer' },
                    doi: { type: 'string' },
                    venue: { type: 'string' },
                  },
                  required: ['title', 'authors'],
                },
                description: 'Key referenced works extracted from the paper text or PDF.',
              },
            },
            required: [
              'tldr',
              'researchProblem',
              'methodology',
              'keyFindings',
              'limitationsAndFutureWork',
              'extractedCitations',
            ],
          },
        },
      });

      if (!rawText) {
        return res.status(502).json({
          error: 'Gemini returned an empty response while analyzing this paper.',
        });
      }

      const parsed = JSON.parse(rawText);
      res.json({
        summary: {
          ...parsed,
          generatedAt: new Date().toISOString(),
          model: modelUsed,
        },
      });
    } catch (err: unknown) {
      respondWithGeminiError(res, err, 'Summarize', 'Failed to summarize paper.');
    }
  });

  // Server-side Gemini automatic topic folder categorization
  app.post('/api/ai/categorize', async (req, res) => {
    try {
      const ai = getGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error: 'Gemini API key is not configured on the server.',
        });
      }

      const { title, abstract, concepts, folders } = req.body ?? {};
      if (!title || !Array.isArray(folders) || folders.length === 0) {
        return res.status(400).json({ error: 'Paper title and folder list are required.' });
      }

      const folderList = folders
        .map(
          (f: { id: string; name: string; parentId?: string | null }) =>
            `- id: "${f.id}", name: "${f.name}"${f.parentId ? ` (child of ${f.parentId})` : ''}`
        )
        .join('\n');

      const { outputText: rawText } = await runInteractionWithFallback(ai, {
        system_instruction:
          'You are an academic librarian. Classify the given paper into the single best matching folderId from the provided list, and suggest up to 3 concise academic tags.',
        input: `Title: ${String(title)}\nAbstract: ${String(abstract || '').slice(0, 2000)}\nConcepts: ${
          Array.isArray(concepts) ? concepts.join(', ') : ''
        }\n\nAvailable Folders:\n${folderList}`,
        store: false,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              folderId: { type: 'string' },
              suggestedTags: {
                type: 'array',
                items: { type: 'string' },
              },
              rationale: { type: 'string' },
            },
            required: ['folderId', 'suggestedTags'],
          },
        },
      });

      if (!rawText) {
        return res.status(502).json({ error: 'Gemini returned an empty categorization.' });
      }

      res.json(JSON.parse(rawText));
    } catch (err: unknown) {
      respondWithGeminiError(res, err, 'Categorize', 'Failed to categorize paper.');
    }
  });

  // Server-side Gemini structured JSON synthesis of all Personal Reading Notes as a State-of-the-Art final report
  app.post('/api/ai/summarize-notes', async (req, res) => {
    try {
      const ai = getGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI note synthesis.',
        });
      }

      const rawEntries = req.body?.entries;
      const rawTopic = typeof req.body?.topic === 'string' ? req.body.topic.trim() : '';
      const rawMode = req.body?.mode === 'summary' ? 'summary' : 'state_of_art';
      const rawLanguage =
        req.body?.language === 'hr'
          ? 'Croatian (hrvatski jezik)'
          : req.body?.language === 'en'
          ? 'English'
          : 'the same language as the user’s topic (or, if no topic is provided, the dominant language of the notes)';
      const includeAbstracts = Boolean(req.body?.includeAbstracts);

      if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
        return res.status(400).json({
          error: 'At least one paper with Personal Reading Notes is required.',
        });
      }

      const cleanEntries = rawEntries
        .map((e: Record<string, unknown>) => ({
          title: String(e?.title || 'Untitled Paper').trim(),
          authors: String(e?.authors || '').trim(),
          year: e?.year ? String(e.year) : '',
          venue: String(e?.venue || '').trim(),
          doi: String(e?.doi || '').trim(),
          folderName: String(e?.folderName || '').trim(),
          notes: String(e?.notes || '').trim(),
          abstract: String(e?.abstract || '').trim(),
        }))
        .filter((e) => e.notes.length > 0 || (includeAbstracts && e.abstract.length > 0))
        .slice(0, 80);

      if (cleanEntries.length === 0) {
        return res.status(400).json({
          error: 'No non-empty Personal Reading Notes found to summarize.',
        });
      }

      const formattedNotes = cleanEntries
        .map((e, idx) => {
          const meta = [
            e.authors,
            e.year,
            e.venue,
            e.folderName ? `Folder: ${e.folderName}` : '',
            e.doi ? `DOI: ${e.doi}` : '',
          ]
            .filter(Boolean)
            .join(' | ');
          const noteSection = e.notes
            ? `Personal Reading Notes:\n${e.notes.slice(0, 3000)}`
            : 'Personal Reading Notes: (none)';
          const abstractSection =
            includeAbstracts && e.abstract
              ? `\nPaper Abstract (supporting context):\n${e.abstract.slice(0, 1200)}`
              : '';
          return `[${idx + 1}] Title: ${e.title}${meta ? `\nMeta: ${meta}` : ''}\n${noteSection}${abstractSection}`;
        })
        .join('\n\n---\n\n');

      const topicDirective = rawTopic
        ? `Target Topic / Research Focus: "${rawTopic}". Anchor the entire synthesis, state-of-the-art analysis, themes, gaps, and per-paper relevance strictly around this topic using the provided sources. If a paper is only tangentially related or unrelated to the topic, explicitly note that instead of inventing connections.`
        : 'No narrow topic was specified: synthesize a comprehensive overview covering all provided reading notes.';

      const modeDirective =
        rawMode === 'state_of_art'
          ? 'Produce a formal final academic report structured as a State-of-the-Art Literature Review (pregled stanja područja): authoritative executive summary, current state of the art prose, thematic synthesis, agreements & divergences, research gaps & limitations, future research directions, per-paper relevance & takeaways, and a clear concluding paragraph.'
          : 'Produce a concise, focused structured summary answering the target topic with key themes, open questions, per-paper takeaways, and a brief conclusion.';

      const { outputText: rawText, modelUsed } = await runInteractionWithFallback(ai, {
        system_instruction: `You are a senior academic researcher writing a rigorous final literature synthesis report strictly grounded in the researcher's provided Personal Reading Notes${
          includeAbstracts ? ' and supporting paper abstracts' : ''
        }. Never fabricate citations, DOIs, numbers, or claims not grounded in the provided texts. Preserve exact paper titles when attributing ideas. Write ALL generated text strictly in ${rawLanguage}. Return valid structured JSON.`,
        input: `${modeDirective}\n\n${topicDirective}\n\nSources (${cleanEntries.length} papers):\n\n${formattedNotes.slice(
          0,
          44000
        )}`,
        store: false,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              reportTitle: {
                type: 'string',
                description: 'Formal concise title for the final report.',
              },
              executiveSummary: {
                type: 'string',
                description: 'A cohesive 3 to 5 sentence executive summary.',
              },
              currentStateOfArt: {
                type: 'string',
                description:
                  'Structured prose (1 to 2 paragraphs) describing the current state of the art, consensus, dominant methods, and maturity of the field based on the sources.',
              },
              keyThemes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    theme: { type: 'string' },
                    summary: { type: 'string' },
                    papers: {
                      type: 'array',
                      items: { type: 'string' },
                      description: 'Exact paper titles associated with this theme.',
                    },
                  },
                  required: ['theme', 'summary', 'papers'],
                },
                description: '2 to 6 cross-cutting themes appearing across the sources.',
              },
              agreementsAndContradictions: {
                type: 'array',
                items: { type: 'string' },
                description: 'Key points where reviewed works align, build on each other, or diverge.',
              },
              researchGaps: {
                type: 'array',
                items: { type: 'string' },
                description: 'Observed limitations, missing evidence, or unresolved research gaps.',
              },
              futureDirections: {
                type: 'array',
                items: { type: 'string' },
                description: 'Actionable future research directions or next-step hypotheses.',
              },
              openQuestions: {
                type: 'array',
                items: { type: 'string' },
                description: 'Specific open questions raised by the notes for follow-up reading.',
              },
              paperHighlights: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    relevance: {
                      type: 'string',
                      description: 'One of: High, Medium, Low (relevance to target topic).',
                    },
                    takeaway: { type: 'string' },
                  },
                  required: ['title', 'relevance', 'takeaway'],
                },
                description: 'One concise takeaway and topic relevance rating for each source paper.',
              },
              conclusion: {
                type: 'string',
                description: 'A crisp closing paragraph summarizing the overall state of knowledge.',
              },
            },
            required: [
              'reportTitle',
              'executiveSummary',
              'currentStateOfArt',
              'keyThemes',
              'agreementsAndContradictions',
              'researchGaps',
              'futureDirections',
              'openQuestions',
              'paperHighlights',
              'conclusion',
            ],
          },
        },
      });

      if (!rawText) {
        return res.status(502).json({
          error: 'Gemini returned an empty response while synthesizing reading notes.',
        });
      }

      const parsed = JSON.parse(rawText);
      res.json({
        summary: {
          reportTitle: String(
            parsed.reportTitle ||
              (rawTopic ? `State-of-the-Art Review: ${rawTopic}` : 'State-of-the-Art Literature Review')
          ),
          topic: rawTopic || undefined,
          mode: rawMode,
          executiveSummary: String(parsed.executiveSummary || ''),
          currentStateOfArt: String(parsed.currentStateOfArt || ''),
          keyThemes: Array.isArray(parsed.keyThemes) ? parsed.keyThemes : [],
          agreementsAndContradictions: Array.isArray(parsed.agreementsAndContradictions)
            ? parsed.agreementsAndContradictions
            : [],
          researchGaps: Array.isArray(parsed.researchGaps) ? parsed.researchGaps : [],
          futureDirections: Array.isArray(parsed.futureDirections) ? parsed.futureDirections : [],
          openQuestions: Array.isArray(parsed.openQuestions) ? parsed.openQuestions : [],
          paperHighlights: Array.isArray(parsed.paperHighlights) ? parsed.paperHighlights : [],
          conclusion: String(parsed.conclusion || ''),
          paperCount: cleanEntries.length,
          usedAbstracts: includeAbstracts,
          generatedAt: new Date().toISOString(),
          model: modelUsed,
        },
      });
    } catch (err: unknown) {
      respondWithGeminiError(res, err, 'Summarize notes', 'Failed to summarize reading notes.');
    }
  });

  // Server-side Gemini extraction of structured references / bibliography from an attached or uploaded PDF
  app.post('/api/ai/extract-references', async (req, res) => {
    try {
      const ai = getGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to extract references from PDFs.',
        });
      }

      const { pdfBase64, pdfMimeType = 'application/pdf', pdfUrl, paperTitle } = req.body ?? {};
      let base64Data = typeof pdfBase64 === 'string' && pdfBase64.trim() ? pdfBase64.trim() : '';

      if (!base64Data && typeof pdfUrl === 'string' && pdfUrl.trim()) {
        if (!isSafeExternalUrl(pdfUrl.trim())) {
          return res.status(400).json({ error: 'Invalid or disallowed PDF URL.' });
        }
        const upstream = await fetch(pdfUrl.trim(), {
          redirect: 'follow',
          headers: {
            'User-Agent': 'ScholarGraph/1.0 (Academic Literature Tool)',
            Accept: 'application/pdf,*/*',
          },
        });
        if (!upstream.ok) {
          return res.status(upstream.status).json({
            error: `Could not download PDF from URL (${upstream.status}). Try uploading the local PDF file instead.`,
          });
        }
        const buffer = Buffer.from(await upstream.arrayBuffer());
        if (buffer.byteLength > 12 * 1024 * 1024) {
          return res.status(413).json({
            error: 'PDF exceeds the 12 MB limit for automatic reference extraction.',
          });
        }
        base64Data = buffer.toString('base64');
      }

      if (!base64Data) {
        return res.status(400).json({
          error: 'Provide a PDF file (base64) or a valid open-access PDF URL.',
        });
      }

      if (base64Data.length > 17 * 1024 * 1024) {
        return res.status(413).json({
          error: 'PDF exceeds the 12 MB limit for reference extraction.',
        });
      }

      const validated = validateAndCleanPdfBase64(base64Data);
      if (!validated.ok) {
        return res.status(422).json({ code: 'INVALID_PDF', error: validated.error });
      }
      base64Data = validated.base64;

      const { outputText: rawText, modelUsed } = await runInteractionWithFallback(ai, {
        system_instruction:
          'You are an academic bibliographer. Extract ALL referenced works listed in the References / Bibliography section of the provided PDF document (up to 150 unique entries). Do not truncate early if more than 40 references are present. Do not fabricate titles, authors, years, venues, or DOIs. Return structured JSON.',
        input: [
          {
            type: 'document',
            mime_type: String(pdfMimeType || 'application/pdf'),
            data: base64Data,
          },
          {
            type: 'text',
            text: `Extract ALL cited references from the complete bibliography/references section of this PDF${
              paperTitle ? ` ("${String(paperTitle)}")` : ''
            } (up to 150 unique entries). For each reference provide title (required), authors array (required), and year, venue, and doi only when clearly printed in the PDF.`,
          },
        ],
        store: false,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              references: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    authors: {
                      type: 'array',
                      items: { type: 'string' },
                    },
                    year: { type: 'integer' },
                    venue: { type: 'string' },
                    doi: { type: 'string' },
                  },
                  required: ['title', 'authors'],
                },
                description: 'All extracted bibliography entries from the PDF (up to 150).',
              },
            },
            required: ['references'],
          },
        },
      });

      if (!rawText) {
        return res.status(502).json({
          error: 'Gemini returned an empty response while extracting references from this PDF.',
        });
      }

      const parsed = JSON.parse(rawText);
      const rawRefs = Array.isArray(parsed.references) ? parsed.references : [];
      const seenKeys = new Set<string>();
      const references = rawRefs
        .map((r: Record<string, unknown>) => ({
          title: String(r?.title || '').trim(),
          authors: Array.isArray(r?.authors)
            ? r.authors.map((a) => String(a || '').trim()).filter(Boolean)
            : [],
          year:
            typeof r?.year === 'number' && Number.isFinite(r.year) && r.year >= 1800 && r.year <= 2100
              ? Math.round(r.year)
              : undefined,
          venue: typeof r?.venue === 'string' && r.venue.trim() ? r.venue.trim() : undefined,
          doi: typeof r?.doi === 'string' && r.doi.trim() ? r.doi.trim() : undefined,
        }))
        .filter((r: { title: string; doi?: string }) => {
          if (r.title.length < 3) return false;
          const key = (r.doi || '').toLowerCase().trim() || r.title.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!key || seenKeys.has(key)) return false;
          seenKeys.add(key);
          return true;
        })
        .slice(0, 150);

      res.json({
        references,
        count: references.length,
        model: modelUsed,
      });
    } catch (err: unknown) {
      respondWithGeminiError(
        res,
        err,
        'Extract PDF references',
        'Failed to extract references from PDF.'
      );
    }
  });

  // Server-side Gemini extraction of paper metadata & searchable plain text from a PDF
  app.post('/api/ai/read-pdf', async (req, res) => {
    try {
      const ai = getGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to read PDFs.',
        });
      }

      const { pdfBase64, pdfMimeType = 'application/pdf', pdfUrl, fileName } = req.body ?? {};
      let base64Data = typeof pdfBase64 === 'string' && pdfBase64.trim() ? pdfBase64.trim() : '';

      if (!base64Data && typeof pdfUrl === 'string' && pdfUrl.trim()) {
        if (!isSafeExternalUrl(pdfUrl.trim())) {
          return res.status(400).json({ error: 'Invalid or disallowed PDF URL.' });
        }
        const upstream = await fetch(pdfUrl.trim(), {
          redirect: 'follow',
          headers: {
            'User-Agent': 'ScholarGraph/1.0 (Academic Literature Tool)',
            Accept: 'application/pdf,*/*',
          },
        });
        if (!upstream.ok) {
          return res.status(upstream.status).json({
            error: `Could not download PDF from URL (${upstream.status}).`,
          });
        }
        const buffer = Buffer.from(await upstream.arrayBuffer());
        if (buffer.byteLength > 12 * 1024 * 1024) {
          return res.status(413).json({
            error: 'PDF exceeds the 12 MB limit for automatic text extraction.',
          });
        }
        base64Data = buffer.toString('base64');
      }

      if (!base64Data) {
        return res.status(400).json({
          error: 'Provide a PDF file (base64) or a valid open-access PDF URL.',
        });
      }

      if (base64Data.length > 17 * 1024 * 1024) {
        return res.status(413).json({
          error: 'PDF exceeds the 12 MB limit for automatic text extraction.',
        });
      }

      const validated = validateAndCleanPdfBase64(base64Data);
      if (!validated.ok) {
        return res.status(422).json({ code: 'INVALID_PDF', error: validated.error });
      }
      base64Data = validated.base64;

      const { outputText: rawText, modelUsed } = await runInteractionWithFallback(ai, {
        system_instruction:
          'You are an academic document parser. Carefully read the provided PDF paper and extract strictly factual bibliographic metadata plus clean searchable plain text of the main article body (preserve headings and key paragraphs; omit repeated headers/footers and page numbers). Do NOT fabricate DOIs, authors, years, or venues. Return valid JSON.',
        input: [
          {
            type: 'document',
            mime_type: String(pdfMimeType || 'application/pdf'),
            data: base64Data,
          },
          {
            type: 'text',
            text: `Extract bibliographic metadata and readable searchable text from this scholarly PDF${
              fileName ? ` (file: "${String(fileName)}")` : ''
            }. Return title, authors array, year (integer if shown), venue/journal, doi (only if explicitly printed), volume, issue, pages, abstract (full abstract text if present), and plainText (clean searchable full text of the paper body, up to 45000 characters).`,
          },
        ],
        store: false,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              authors: {
                type: 'array',
                items: { type: 'string' },
              },
              year: { type: 'integer' },
              venue: { type: 'string' },
              doi: { type: 'string' },
              volume: { type: 'string' },
              issue: { type: 'string' },
              pages: { type: 'string' },
              abstract: { type: 'string' },
              plainText: {
                type: 'string',
                description: 'Clean searchable plain text extracted from the PDF content (up to 45000 chars).',
              },
            },
            required: ['title', 'authors', 'plainText'],
          },
        },
      });

      if (!rawText) {
        return res.status(502).json({
          error: 'Gemini returned an empty response while reading this PDF.',
        });
      }

      const parsed = JSON.parse(rawText);
      res.json({
        metadata: {
          title: typeof parsed.title === 'string' ? parsed.title.trim() : '',
          authors: Array.isArray(parsed.authors)
            ? parsed.authors.map((a: unknown) => String(a || '').trim()).filter(Boolean)
            : [],
          year:
            typeof parsed.year === 'number' &&
            Number.isFinite(parsed.year) &&
            parsed.year >= 1800 &&
            parsed.year <= 2100
              ? Math.round(parsed.year)
              : undefined,
          venue: typeof parsed.venue === 'string' ? parsed.venue.trim() : '',
          doi: typeof parsed.doi === 'string' ? parsed.doi.trim() : '',
          volume: typeof parsed.volume === 'string' ? parsed.volume.trim() : '',
          issue: typeof parsed.issue === 'string' ? parsed.issue.trim() : '',
          pages: typeof parsed.pages === 'string' ? parsed.pages.trim() : '',
          abstract: typeof parsed.abstract === 'string' ? parsed.abstract.trim() : '',
        },
        plainText: typeof parsed.plainText === 'string' ? parsed.plainText.slice(0, 60000) : '',
        model: modelUsed,
      });
    } catch (err: unknown) {
      respondWithGeminiError(res, err, 'Read PDF', 'Failed to extract metadata and text from PDF.');
    }
  });

  // Backend proxy for optional authenticated connectors (Semantic Scholar, Scopus, Web of Science)
  app.post('/api/search/connector', async (req, res) => {
    try {
      const { source, query, apiKey, limit = 10, doi } = req.body ?? {};
      if (!source || (!query && !doi)) {
        return res.status(400).json({ error: 'source and query are required.' });
      }

      if (source === 'semanticscholar') {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (apiKey && typeof apiKey === 'string' && apiKey.trim()) {
          headers['x-api-key'] = apiKey.trim();
        }
        const fields =
          'paperId,externalIds,title,abstract,year,venue,citationCount,referenceCount,openAccessPdf,authors,url';

        const url = doi
          ? `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(doi)}?fields=${fields}`
          : `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(
              String(query)
            )}&limit=${Math.min(Number(limit) || 10, 20)}&fields=${fields}`;

        const upstream = await fetch(url, { headers });
        if (!upstream.ok) {
          const text = await upstream.text().catch(() => '');
          return res.status(upstream.status).json({
            error: `Semantic Scholar API error (${upstream.status}): ${text.slice(0, 180)}`,
          });
        }
        const data = await upstream.json();
        return res.json({ source: 'semanticscholar', data: doi ? { data: [data] } : data });
      }

      if (source === 'scopus') {
        if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
          return res.status(401).json({
            error: 'Scopus requires an Elsevier API key. Add it in Database Settings.',
          });
        }
        const q = doi ? `DOI(${doi})` : `TITLE-ABS-KEY(${String(query)})`;
        const url = `https://api.elsevier.com/content/search/scopus?query=${encodeURIComponent(
          q
        )}&count=${Math.min(Number(limit) || 10, 20)}`;
        const upstream = await fetch(url, {
          headers: {
            Accept: 'application/json',
            'X-ELS-APIKey': apiKey.trim(),
          },
        });
        if (!upstream.ok) {
          return res.status(upstream.status).json({
            error: `Scopus API error (${upstream.status}). Check your Elsevier API key or institutional access.`,
          });
        }
        const data = await upstream.json();
        return res.json({ source: 'scopus', data });
      }

      if (source === 'wos') {
        if (!apiKey || typeof apiKey !== 'string' || !apiKey.trim()) {
          return res.status(401).json({
            error: 'Web of Science requires a Clarivate API key. Add it in Database Settings.',
          });
        }
        const q = doi ? `DO=${doi}` : `TS=(${String(query)})`;
        const url = `https://api.clarivate.com/apis/wos-starter/v1/documents?q=${encodeURIComponent(
          q
        )}&limit=${Math.min(Number(limit) || 10, 20)}`;
        const upstream = await fetch(url, {
          headers: {
            Accept: 'application/json',
            'X-ApiKey': apiKey.trim(),
          },
        });
        if (!upstream.ok) {
          return res.status(upstream.status).json({
            error: `Web of Science API error (${upstream.status}). Verify your Clarivate Starter API key.`,
          });
        }
        const data = await upstream.json();
        return res.json({ source: 'wos', data });
      }

      return res.status(400).json({ error: `Unsupported connector: ${String(source)}` });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Connector request failed.';
      res.status(500).json({ error: message });
    }
  });

  // Safe proxy for fetching open-access PDFs (for ZIP bundling or individual downloads)
  app.get('/api/pdf/proxy', async (req, res) => {
    try {
      const targetUrl = String(req.query.url || '');
      if (!targetUrl || !isSafeExternalUrl(targetUrl)) {
        return res.status(400).json({ error: 'Invalid or disallowed PDF URL.' });
      }
      const upstream = await fetch(targetUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent': 'ScholarGraph/1.0 (Academic Literature Tool)',
          Accept: 'application/pdf,*/*',
        },
      });
      if (!upstream.ok) {
        return res.status(upstream.status).json({ error: `Could not fetch PDF (${upstream.status}).` });
      }
      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (!isValidPdfBuffer(buffer)) {
        return res.status(422).json({
          code: 'INVALID_PDF',
          error: looksLikeHtmlOrXml(buffer)
            ? 'The publisher returned a web page or error response instead of a PDF file.'
            : 'The remote file is empty, corrupted, or not a valid PDF document.',
        });
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buffer);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'PDF proxy failed.';
      res.status(502).json({ error: message });
    }
  });

  // Semantic Scholar references proxy for recursive crawl
  app.post('/api/crawl/semanticscholar', async (req, res) => {
    try {
      const { doi, apiKey, limit = 8 } = req.body ?? {};
      if (!doi) {
        return res.status(400).json({ error: 'DOI is required.' });
      }
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (apiKey && typeof apiKey === 'string' && apiKey.trim()) {
        headers['x-api-key'] = apiKey.trim();
      }
      const url = `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(
        doi
      )}/references?fields=citedPaper.paperId,citedPaper.externalIds,citedPaper.title,citedPaper.abstract,citedPaper.year,citedPaper.venue,citedPaper.citationCount,citedPaper.openAccessPdf,citedPaper.authors&limit=${Math.min(
        Number(limit) || 8,
        20
      )}`;
      const upstream = await fetch(url, { headers });
      if (!upstream.ok) {
        return res.status(upstream.status).json({
          error: `Semantic Scholar references error (${upstream.status}).`,
        });
      }
      const data = await upstream.json();
      res.json(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to crawl references.';
      res.status(500).json({ error: message });
    }
  });

  if (isProduction) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ScholarGraph server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ScholarGraph server:', err);
  process.exit(1);
});
