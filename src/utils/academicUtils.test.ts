import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSimilarityEdges,
  categorizePaperFallback,
  detectQueryType,
  exportToBibTeX,
  exportToCSLJSON,
  exportToCSV,
  exportToRIS,
  formatCitation,
  formatPdfFilename,
  getFolderPath,
  normalizeDoi,
  parseBibTeX,
  reconstructOpenAlexAbstract,
  stableShortHash,
  dedupeById,
  getTagColorMap,
  getPapersWithNotes,
  buildNotesReportMarkdown,
  buildNotesReportText,
  buildNotesReportCsv,
  buildNotesReportHtml,
  computeEgoSubgraph,
  buildSummaryReportMarkdown,
  buildSummaryReportText,
  buildSummaryReportCsv,
  buildSummaryReportHtml,
  stripDataUrlPrefix,
  hasPdfMagicHeader,
  isLikelyValidPdfBytes,
  mergeExtractedReferences,
  candidateToExtractedReference,
} from './academicUtils';
import type { GraphEdge, NotesReportSummary, Paper, TopicFolder } from '../types/scholar';

const samplePaper: Paper = {
  id: 'p-1',
  title: 'Attention Is All You Need',
  authors: [
    { name: 'Ashish Vaswani' },
    { name: 'Noam Shazeer' },
    { name: 'Niki Parmar' },
  ],
  year: 2017,
  venue: 'Advances in Neural Information Processing Systems',
  doi: '10.48550/arXiv.1706.03762',
  abstract: 'We propose a new simple network architecture, the Transformer, based solely on attention mechanisms.',
  citationCount: 120000,
  source: 'openalex',
  folderId: 'f-transformers',
  tags: ['Transformers', 'Attention'],
  addedAt: '2026-01-01T00:00:00.000Z',
  volume: '30',
  pages: '5998-6008',
};

const sampleFolders: TopicFolder[] = [
  { id: 'f-root', name: 'Foundation Models', parentId: null, color: '#3b82f6', createdAt: '' },
  { id: 'f-transformers', name: 'Transformer Architectures', parentId: 'f-root', color: '#2563eb', createdAt: '' },
  { id: 'f-bio', name: 'Protein Folding & BioAI', parentId: null, color: '#0f766e', createdAt: '' },
];

test('detectQueryType accurately identifies DOIs, URLs, authors, and keywords', () => {
  assert.equal(detectQueryType('10.1038/s41586-021-03819-2').type, 'doi');
  assert.equal(
    detectQueryType('https://doi.org/10.1038/s41586-021-03819-2').doi,
    '10.1038/s41586-021-03819-2'
  );
  assert.equal(detectQueryType('author: Vaswani').type, 'author');
  assert.equal(detectQueryType('Vaswani, A.').type, 'author');
  assert.equal(detectQueryType('graph retrieval augmented generation').type, 'keywords');
});

test('normalizeDoi strips prefixes and trailing punctuation', () => {
  assert.equal(normalizeDoi('DOI: 10.1038/nature14539.'), '10.1038/nature14539');
  assert.equal(normalizeDoi('not-a-doi'), undefined);
});

test('formatCitation produces expected strings across all 5 styles', () => {
  const apa = formatCitation(samplePaper, 'apa7');
  assert.match(apa, /Vaswani, A\., Shazeer, N\., & Parmar, N\. \(2017\)\./);
  assert.match(apa, /Attention Is All You Need\./);

  const mla = formatCitation(samplePaper, 'mla9');
  assert.match(mla, /Vaswani, Ashish, et al\./);

  const chicago = formatCitation(samplePaper, 'chicago');
  assert.match(chicago, /Vaswani, Ashish, Noam Shazeer, and Niki Parmar\./);

  const ieee = formatCitation(samplePaper, 'ieee', 0);
  assert.match(ieee, /^\[1\] A\. Vaswani, N\. Shazeer, and N\. Parmar/);

  const harvard = formatCitation(samplePaper, 'harvard');
  assert.match(harvard, /Vaswani, A\., Shazeer, N\. and Parmar, N\. \(2017\)/);

  const mdpi = formatCitation(samplePaper, 'mdpi', 0);
  assert.match(mdpi, /^1\. Vaswani, A\.; Shazeer, N\.; Parmar, N\. Attention Is All You Need\. Advances in Neural Information Processing Systems 2017, 30, 5998-6008\./);
});

test('BibTeX export and parse roundtrip preserves core fields', () => {
  const bib = exportToBibTeX([samplePaper]);
  assert.match(bib, /@article\{vaswani2017attention/);
  const parsed = parseBibTeX(bib);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, samplePaper.title);
  assert.equal(parsed[0].year, 2017);
  assert.equal(parsed[0].authors.length, 3);
  assert.equal(parsed[0].doi, normalizeDoi(samplePaper.doi));
});

test('RIS, CSL-JSON, and CSV exports contain required structured data', () => {
  const ris = exportToRIS([samplePaper]);
  assert.match(ris, /TY {2}- JOUR/);
  assert.match(ris, /AU {2}- Ashish Vaswani/);
  assert.match(ris, /ER {2}- /);

  const csl = JSON.parse(exportToCSLJSON([samplePaper]));
  assert.equal(csl[0].title, samplePaper.title);
  assert.equal(csl[0].author[0].family, 'Vaswani');

  const csv = exportToCSV([samplePaper], sampleFolders);
  assert.match(csv, /Topic Folder/);
  assert.match(csv, /Transformer Architectures/);
});

test('categorizePaperFallback assigns papers to closest research folder', () => {
  const bioMatch = categorizePaperFallback(
    {
      title: 'Highly accurate protein structure prediction with AlphaFold',
      abstract: 'Predicting 3D protein structures from amino acid sequences for biology.',
      tags: ['Protein Folding'],
    },
    sampleFolders
  );
  assert.equal(bioMatch.folderId, 'f-bio');

  const tfMatch = categorizePaperFallback(
    {
      title: 'Scaling laws for neural language models and attention transformers',
      abstract: 'Autoregressive transformer models scale predictably.',
      tags: [],
    },
    sampleFolders
  );
  assert.equal(tfMatch.folderId, 'f-transformers');
});

test('buildSimilarityEdges links papers with overlapping topics without duplicating citations', () => {
  const p2: Paper = {
    ...samplePaper,
    id: 'p-2',
    title: 'BERT: Pre-training of Deep Bidirectional Transformers',
    tags: ['Transformers', 'Attention'],
  };
  const edges = buildSimilarityEdges([samplePaper, p2], []);
  assert.equal(edges.length, 1);
  assert.equal(edges[0].type, 'similarity');

  const withCitation = buildSimilarityEdges(
    [samplePaper, p2],
    [{ id: 'c-1', source: 'p-2', target: 'p-1', type: 'citation', weight: 1 }]
  );
  assert.equal(withCitation.length, 0);
});

test('getFolderPath resolves nested folder hierarchy for ZIP packaging', () => {
  assert.deepEqual(getFolderPath('f-transformers', sampleFolders), [
    'Foundation_Models',
    'Transformer_Architectures',
  ]);
});

test('reconstructOpenAlexAbstract restores word order from inverted index', () => {
  const result = reconstructOpenAlexAbstract({
    Knowledge: [0],
    graphs: [1],
    improve: [2],
    reasoning: [3],
  });
  assert.equal(result, 'Knowledge graphs improve reasoning');
});

test('stableShortHash distinguishes references sharing a long prefix', () => {
  const a = 'British Standards Institution (2015) BS EN 1991-1-1 Eurocode 1';
  const b = 'British Standards Institution (2018) BS EN 1992-1-1 Eurocode 2';
  assert.notEqual(stableShortHash(a), stableShortHash(b));
  assert.equal(stableShortHash(a), stableShortHash(a));
});

test('dedupeById preserves first occurrence and removes duplicate keys', () => {
  const items = [
    { id: 'cr-ref-bsi', title: 'First' },
    { id: 'cr-ref-bsi', title: 'Duplicate' },
    { id: 'cr-ref-other', title: 'Other' },
  ];
  const deduped = dedupeById(items);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].title, 'First');
  assert.equal(deduped[1].id, 'cr-ref-other');
});

test('getTagColorMap assigns consistent hex colors across unique tags', () => {
  const map = getTagColorMap(['Transformers', 'RAG', 'Transformers', 'BioAI']);
  assert.equal(map.size, 3);
  assert.match(map.get('BioAI') || '', /^#[0-9A-F]{6}$/i);
  assert.notEqual(map.get('BioAI'), map.get('RAG'));
});

test('getPapersWithNotes filters papers by non-empty notes and nested folder scope', () => {
  const notedRoot: Paper = {
    ...samplePaper,
    id: 'p-noted-tf',
    folderId: 'f-transformers',
    notes: 'Key insight on scaled dot-product attention.',
    updatedAt: '2026-02-01T00:00:00.000Z',
  };
  const notedBio: Paper = {
    ...samplePaper,
    id: 'p-noted-bio',
    title: 'AlphaFold2',
    folderId: 'f-bio',
    notes: 'Uses Evoformer blocks.',
    updatedAt: '2026-03-01T00:00:00.000Z',
  };
  const blankNote: Paper = {
    ...samplePaper,
    id: 'p-blank',
    notes: '   ',
  };

  const all = getPapersWithNotes([notedRoot, notedBio, blankNote], sampleFolders, 'all');
  assert.deepEqual(
    all.map((p) => p.id),
    ['p-noted-bio', 'p-noted-tf']
  );

  const rootScoped = getPapersWithNotes([notedRoot, notedBio, blankNote], sampleFolders, 'f-root');
  assert.deepEqual(
    rootScoped.map((p) => p.id),
    ['p-noted-tf']
  );
});

test('notes report formatters include paper titles, notes, and State-of-the-Art AI synthesis', () => {
  const noted: Paper = {
    ...samplePaper,
    notes: 'Compare quadratic attention cost against linear alternatives.',
  };
  const aiSummary: NotesReportSummary = {
    reportTitle: 'State-of-the-Art Review: Efficient Attention',
    topic: 'Efficient Attention',
    mode: 'state_of_art',
    executiveSummary: 'Notes highlight efficiency trade-offs in attention mechanisms.',
    currentStateOfArt: 'Self-attention dominates sequence modeling while prompting sparse alternatives.',
    keyThemes: [
      {
        theme: 'Attention Efficiency',
        summary: 'Quadratic scaling motivates sparse variants.',
        papers: ['Attention Is All You Need'],
      },
    ],
    agreementsAndContradictions: ['Consensus exists on parallelization benefits over RNNs.'],
    researchGaps: ['Long-context recall benchmarks remain limited in notes.'],
    futureDirections: ['Evaluate hybrid sparse-dense attention architectures.'],
    openQuestions: ['How well do linear variants retain long-context recall?'],
    paperHighlights: [
      {
        title: 'Attention Is All You Need',
        relevance: 'High',
        takeaway: 'Baseline architecture with quadratic attention cost.',
      },
    ],
    conclusion: 'Efficiency improvements remain a central research trajectory.',
    paperCount: 1,
    generatedAt: '2026-03-10T00:00:00.000Z',
    model: 'gemini-helium',
  };

  const md = buildNotesReportMarkdown([noted], sampleFolders, aiSummary, 'All Publications');
  assert.match(md, /# State-of-the-Art Review: Efficient Attention/);
  assert.match(md, /Focus Topic:\*\* Efficient Attention/);
  assert.match(md, /State of the Art \(Pregled stanja područja\)/);
  assert.match(md, /Research Gaps & Limitations/);
  assert.match(md, /Future Directions/);
  assert.match(md, /## Conclusion/);
  assert.match(md, /### 1\. Attention Is All You Need/);
  assert.match(md, /## References/);
  assert.match(md, /Compare quadratic attention cost against linear alternatives\./);

  const txt = buildNotesReportText([noted], sampleFolders, aiSummary, 'All Publications');
  assert.match(txt, /STATE-OF-THE-ART REVIEW: EFFICIENT ATTENTION/);
  assert.match(txt, /Focus Topic: Efficient Attention/);
  assert.match(txt, /STATE OF THE ART \(PREGLED STANJA PODRUČJA\)/);
  assert.match(txt, /REFERENCES/);

  const csv = buildNotesReportCsv([noted], sampleFolders, aiSummary);
  assert.match(csv, /Topic Relevance,Personal Reading Notes,AI Takeaway/);
  assert.match(csv, /High/);
  assert.match(csv, /Baseline architecture with quadratic attention cost\./);

  const html = buildNotesReportHtml([noted], sampleFolders, aiSummary, 'All Publications');
  assert.match(html, /<h1>State-of-the-Art Review: Efficient Attention<\/h1>/);
  assert.match(html, /State of the Art \(Pregled stanja područja\)/);
  assert.match(html, /<blockquote>Compare quadratic attention cost against linear alternatives\.<\/blockquote>/);
  assert.match(html, /<h2>References<\/h2>/);
});

test('computeEgoSubgraph returns only focus node and reachable nodes within maxHops', () => {
  const makePaper = (id: string): Paper => ({
    ...samplePaper,
    id,
    title: `Paper ${id}`,
  });
  const nodes = ['a', 'b', 'c', 'd', 'e', 'iso'].map(makePaper);
  const edges: GraphEdge[] = [
    { id: 'e1', source: 'a', target: 'b', type: 'citation', weight: 1 },
    { id: 'e2', source: 'b', target: 'c', type: 'citation', weight: 1 },
    { id: 'e3', source: 'c', target: 'd', type: 'citation', weight: 1 },
    { id: 'e4', source: 'd', target: 'e', type: 'citation', weight: 1 },
    { id: 'sim1', source: 'a', target: 'iso', type: 'similarity', weight: 0.4 },
  ];

  // Default maxHops (1 hop, citation only) returns only focus node 'a' and direct neighbor 'b'
  const subDefault = computeEgoSubgraph('a', nodes, edges);
  assert.deepEqual(
    subDefault.nodes.map((n) => n.id).sort(),
    ['a', 'b']
  );

  // Explicit 3 hops (citation only) excludes 'e' (4 hops) and 'iso' (similarity edge)
  const sub3 = computeEgoSubgraph('a', nodes, edges, 3, false);
  assert.deepEqual(
    sub3.nodes.map((n) => n.id).sort(),
    ['a', 'b', 'c', 'd']
  );
  assert.equal(sub3.distances.get('a'), 0);
  assert.equal(sub3.distances.get('d'), 3);
  assert.equal(sub3.edges.length, 3);

  // 1 hop from 'a' includes only 'a' and 'b'
  const sub1 = computeEgoSubgraph('a', nodes, edges, 1, false);
  assert.deepEqual(
    sub1.nodes.map((n) => n.id).sort(),
    ['a', 'b']
  );

  // Including similarity edges reaches 'iso' at hop 1
  const subSim = computeEgoSubgraph('a', nodes, edges, 1, true);
  assert.deepEqual(
    subSim.nodes.map((n) => n.id).sort(),
    ['a', 'b', 'iso']
  );
});

test('summary report formatters support both by-paper and by-topic views', () => {
  const p1: Paper = {
    ...samplePaper,
    id: 'p-s1',
    folderId: 'f-transformers',
    summary: {
      tldr: 'Introduces the Transformer architecture.',
      researchProblem: 'Recurrence limits parallel training.',
      methodology: 'Multi-head self-attention encoder-decoder.',
      keyFindings: ['Achieves 28.4 BLEU on WMT14 EN-DE.'],
      limitationsAndFutureWork: 'Quadratic memory with sequence length.',
      extractedCitations: [],
      generatedAt: '2026-03-01T00:00:00.000Z',
      model: 'gemini-helium',
    },
  };
  const p2: Paper = {
    ...samplePaper,
    id: 'p-s2',
    title: 'AlphaFold2',
    folderId: 'f-bio',
    year: 2021,
  };

  const mdTopic = buildSummaryReportMarkdown([p1, p2], sampleFolders, 'topic', 'All');
  assert.match(mdTopic, /## Transformer Architectures/);
  assert.match(mdTopic, /## Protein Folding & BioAI/);
  assert.match(mdTopic, /Introduces the Transformer architecture\./);
  assert.match(mdTopic, /No AI summary generated yet\./);

  const mdPaper = buildSummaryReportMarkdown([p1, p2], sampleFolders, 'paper', 'All');
  assert.match(mdPaper, /### 1\. Attention Is All You Need/);
  assert.match(mdPaper, /View:\*\* By Paper/);

  const txt = buildSummaryReportText([p1, p2], sampleFolders, 'topic', 'All');
  assert.match(txt, /TOPIC: TRANSFORMER ARCHITECTURES/);

  const csv = buildSummaryReportCsv([p1, p2], sampleFolders);
  assert.match(csv, /Has AI Summary/);
  assert.match(csv, /,Yes,/);
  assert.match(csv, /,No,/);

  const html = buildSummaryReportHtml([p1, p2], sampleFolders, 'topic', 'All');
  assert.match(html, /Transformer Architectures/);
  assert.match(html, /Introduces the Transformer architecture\./);
});

test('PDF validation helpers reject empty, HTML, and malformed payloads while accepting valid headers', () => {
  const enc = new TextEncoder();
  const validPdf = enc.encode('%PDF-1.7\n' + '0'.repeat(120) + '\n%%EOF');
  const preamblePdf = enc.encode('\r\n  %PDF-1.4\n' + 'x'.repeat(120) + '\n%%EOF');
  const htmlPage = enc.encode('<!doctype html><html><body>Cloudflare challenge</body></html>' + ' '.repeat(120));
  const tinyPdf = enc.encode('%PDF-1.4\n%%EOF');
  const empty = new Uint8Array(0);

  assert.equal(hasPdfMagicHeader(validPdf), true);
  assert.equal(hasPdfMagicHeader(preamblePdf), true);
  assert.equal(hasPdfMagicHeader(htmlPage), false);
  assert.equal(hasPdfMagicHeader(empty), false);

  assert.equal(isLikelyValidPdfBytes(validPdf), true);
  assert.equal(isLikelyValidPdfBytes(preamblePdf), true);
  assert.equal(isLikelyValidPdfBytes(htmlPage), false);
  assert.equal(isLikelyValidPdfBytes(tinyPdf), false);
  assert.equal(isLikelyValidPdfBytes(empty), false);

  assert.equal(stripDataUrlPrefix('data:application/pdf;base64, JVBERi0x\nLjQ= '), 'JVBERi0xLjQ=');
  assert.equal(stripDataUrlPrefix('  JVBERi0xLjQ=  '), 'JVBERi0xLjQ=');
});

test('formatPdfFilename caps total length to 60 characters including title start, year, and .pdf', () => {
  const shortName = formatPdfFilename('Attention Is All You Need', 2017);
  assert.equal(shortName, 'Attention_Is_All_You_Need_2017.pdf');
  assert.ok(shortName.length <= 60);

  const longName = formatPdfFilename(
    'A Very Long Academic Publication Title About Graph Retrieval Augmented Generation and Multi-Hop Citation Networks',
    2026
  );
  assert.ok(longName.length <= 60, `Expected <= 60 chars, got ${longName.length}: ${longName}`);
  assert.ok(longName.startsWith('A_Very_Long_Academic_Publication_Title'));
  assert.ok(longName.endsWith('_2026.pdf'));
  assert.equal(longName.includes('__'), false);
  assert.equal(longName.includes('_.pdf'), false);

  const diacriticName = formatPdfFilename(
    'Optimizacija prometnog toka na raskrižjima u gradskim središtima',
    2025
  );
  assert.ok(diacriticName.length <= 60);
  assert.ok(diacriticName.endsWith('_2025.pdf'));
  assert.ok(diacriticName.includes('raskrizjima'));

  const fromFilename = formatPdfFilename('downloaded_paper.pdf', 2024);
  assert.equal(fromFilename, 'downloaded_paper_2024.pdf');

  const noYear = formatPdfFilename('x'.repeat(100));
  assert.equal(noYear.length, 60);
  assert.ok(noYear.endsWith('.pdf'));
});

test('mergeExtractedReferences deduplicates by DOI, OpenAlex ID, and title while enriching fields', () => {
  const merged = mergeExtractedReferences(
    [
      {
        title: 'Track Geometry Degradation Model',
        authors: ['A. Smith'],
        doi: '10.1000/track.1',
      },
      {
        title: 'Rail Inspection Scheduling',
        authors: ['B. Jones'],
        openAlexId: 'https://openalex.org/W999',
      },
    ],
    [
      {
        title: 'Track Geometry Degradation Model',
        authors: ['A. Smith', 'C. Lee'],
        year: 2023,
        venue: 'Railway Eng.',
        doi: 'https://doi.org/10.1000/track.1',
      },
      candidateToExtractedReference({
        title: 'Rail Inspection Scheduling',
        authors: [{ name: 'B. Jones' }],
        year: 2024,
        openAlexId: 'W999',
      }),
      {
        title: 'New Citing Paper',
        authors: ['D. Novak'],
        year: 2025,
      },
    ]
  );

  assert.equal(merged.length, 3);
  assert.equal(merged[0].year, 2023);
  assert.equal(merged[0].venue, 'Railway Eng.');
  assert.deepEqual(merged[0].authors, ['A. Smith', 'C. Lee']);
  assert.equal(merged[1].year, 2024);
  assert.equal(merged[1].openAlexId, 'W999');
  assert.equal(merged[2].title, 'New Citing Paper');
});


