import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DRIVE_MANIFEST_VERSION,
  buildDriveManifest,
  buildFileIndex,
  buildUniquePaperBaseNames,
  formatPaperAssetBaseName,
  formatPaperMetadataText,
  formatPaperNotesText,
  formatPaperSummaryText,
  isRemoteNewer,
  mergePapersWithDriveAndLocal,
  parseDriveManifest,
} from './driveSyncUtils';
import type { AppSettings, GraphEdge, Paper, TopicFolder } from '../types/scholar';

const sampleSettings: AppSettings = {
  demoMode: false,
  activeSources: ['openalex', 'crossref'],
  apiKeys: {
    semanticScholarApiKey: 'SECRET-S2',
    scopusApiKey: 'SECRET-SCOPUS',
    wosApiKey: 'SECRET-WOS',
  },
  defaultBibStyle: 'apa7',
  theme: 'light',
  autoCategorizeOnIngest: true,
};

const sampleFolder: TopicFolder = {
  id: 'folder-inbox',
  name: 'Rail Engineering',
  parentId: null,
  color: '#64748B',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const samplePaper: Paper = {
  id: 'p-1',
  title: 'A Segment Level Risk-Based Model for Optimizing Track Geometry Inspection Intervals',
  authors: [{ name: 'A. Researcher' }],
  year: 2026,
  venue: 'Transport Research',
  doi: '10.1000/test.2026',
  abstract: 'Test abstract content.',
  citationCount: 12,
  source: 'openalex',
  folderId: 'folder-inbox',
  tags: ['Rail', 'Risk'],
  notes: 'Key insight about inspection intervals.',
  summary: {
    tldr: 'Risk-based inspection model reduces unnecessary checks.',
    researchProblem: 'High inspection cost on low-risk segments.',
    methodology: 'Segment-level risk scoring.',
    keyFindings: ['30% fewer inspections', 'Maintained safety margin'],
    limitationsAndFutureWork: 'Needs longer validation window.',
    extractedCitations: [{ title: 'Prior Rail Model', authors: ['J. Doe'], year: 2022 }],
    generatedAt: '2026-02-01T00:00:00.000Z',
    model: 'gemini-helium',
  },
  addedAt: '2026-01-02T00:00:00.000Z',
  localPdfId: 'pdf-1',
  localPdfName: 'A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.pdf',
};

const sampleEdge: GraphEdge = {
  id: 'e-1',
  source: 'p-1',
  target: 'p-2',
  type: 'citation',
  weight: 1,
};

test('formatPaperAssetBaseName matches exact 60-char PDF/TXT naming specification', () => {
  const base = formatPaperAssetBaseName(samplePaper.title, 2026);
  assert.equal(base, 'A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026');
  assert.equal(`${base}.pdf`.length, 60);
  assert.equal(`${base}.txt`.length, 60);
});

test('buildUniquePaperBaseNames avoids collisions while keeping names <= 60 chars', () => {
  const dupA = { id: 'paper-alpha', title: samplePaper.title, year: 2026 };
  const dupB = { id: 'paper-beta', title: samplePaper.title, year: 2026 };
  const map = buildUniquePaperBaseNames([dupA, dupB]);
  const nameA = map.get('paper-alpha')!;
  const nameB = map.get('paper-beta')!;
  assert.notEqual(nameA, nameB);
  assert.ok(`${nameA}.pdf`.length <= 60);
  assert.ok(`${nameB}.pdf`.length <= 60);
  assert.ok(nameB.endsWith('_2026'));
});

test('buildFileIndex and companion text formatters link all 5 folders cleanly', () => {
  const baseNames = buildUniquePaperBaseNames([samplePaper]);
  const index = buildFileIndex([samplePaper], baseNames, { 'p-1': 'Full text body' });
  const links = index['p-1'];
  assert.equal(links.pdf, 'pdfs/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.pdf');
  assert.equal(links.text, 'texts/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt');
  assert.equal(links.metadata, 'metadata/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt');
  assert.equal(links.summary, 'summary/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt');
  assert.equal(links.notes, 'notes/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt');

  const metaTxt = formatPaperMetadataText(samplePaper, [sampleFolder], links);
  assert.ok(metaTxt.includes(samplePaper.title));
  assert.ok(metaTxt.includes('Linked Files:'));
  assert.ok(metaTxt.includes(links.summary!));
  assert.ok(metaTxt.includes(links.notes!));

  const sumTxt = formatPaperSummaryText(samplePaper)!;
  assert.ok(sumTxt.includes('Risk-based inspection model'));
  assert.ok(sumTxt.includes('30% fewer inspections'));

  const notesTxt = formatPaperNotesText(samplePaper)!;
  assert.ok(notesTxt.includes('Key insight about inspection intervals.'));
});

test('buildDriveManifest excludes secret apiKeys and roundtrips fileIndex & all asset maps', () => {
  const baseNames = buildUniquePaperBaseNames([samplePaper]);
  const fileIndex = buildFileIndex([samplePaper], baseNames, { 'p-1': 'Full text' });
  const manifest = buildDriveManifest(
    [samplePaper, samplePaper],
    [sampleFolder],
    [sampleEdge],
    sampleSettings,
    {
      'pdf-1': {
        driveFileId: 'drive-pdf-1',
        name: 'A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.pdf',
        path: 'pdfs/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.pdf',
        size: 1024,
        updatedAt: '2026-02-01T00:00:00.000Z',
      },
    },
    {
      'p-1': {
        driveFileId: 'drive-txt-1',
        name: 'A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt',
        path: 'texts/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt',
        updatedAt: '2026-02-01T00:00:00.000Z',
      },
    },
    '2026-02-01T10:00:00.000Z',
    {
      metadataFiles: {
        'p-1': {
          driveFileId: 'drive-meta-1',
          name: 'A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt',
          path: 'metadata/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt',
          updatedAt: '2026-02-01T00:00:00.000Z',
        },
      },
      summaryFiles: {
        'p-1': {
          driveFileId: 'drive-sum-1',
          name: 'A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt',
          path: 'summary/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt',
          updatedAt: '2026-02-01T00:00:00.000Z',
        },
      },
      notesFiles: {
        'p-1': {
          driveFileId: 'drive-notes-1',
          name: 'A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt',
          path: 'notes/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt',
          updatedAt: '2026-02-01T00:00:00.000Z',
        },
      },
      fileIndex,
    }
  );

  assert.equal(manifest.version, DRIVE_MANIFEST_VERSION);
  assert.equal(manifest.papers.length, 1);
  assert.equal(JSON.stringify(manifest).includes('SECRET-S2'), false);
  assert.equal(JSON.stringify(manifest).includes('SECRET-SCOPUS'), false);

  const parsed = parseDriveManifest(JSON.parse(JSON.stringify(manifest)));
  assert.ok(parsed);
  assert.equal(parsed.metadataFiles['p-1']?.driveFileId, 'drive-meta-1');
  assert.equal(parsed.summaryFiles['p-1']?.driveFileId, 'drive-sum-1');
  assert.equal(parsed.notesFiles['p-1']?.driveFileId, 'drive-notes-1');
  assert.equal(
    parsed.fileIndex['p-1']?.metadata,
    'metadata/A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.txt'
  );
});

test('parseDriveManifest rejects invalid non-object input and normalizes malformed entries', () => {
  assert.equal(parseDriveManifest(null), null);
  assert.equal(parseDriveManifest('bad'), null);
  const parsed = parseDriveManifest({
    papers: [{ id: 'x', source: 'unknown-src' }, { missingId: true }],
    folders: [{ id: 'f1' }],
    edges: [{ id: 'e1', source: 'a', target: 'b', type: 'weird' }, { id: 'broken' }],
  });
  assert.ok(parsed);
  assert.equal(parsed.papers.length, 1);
  assert.equal(parsed.papers[0].source, 'manual');
  assert.equal(parsed.edges.length, 1);
  assert.equal(parsed.edges[0].type, 'citation');
});

test('mergePapersWithDriveAndLocal preserves local PDF links and Drive PDF availability', () => {
  const driveOnlyPaper: Paper = { ...samplePaper, localPdfId: undefined, localPdfName: undefined };
  const localPaper: Paper = {
    ...samplePaper,
    localPdfId: 'local-pdf-99',
    localPdfName: 'Local_Copy_2026.pdf',
    localPdfSize: 2048,
  };
  const merged = mergePapersWithDriveAndLocal([driveOnlyPaper], [localPaper], {});
  assert.equal(merged[0].localPdfId, 'local-pdf-99');
  assert.equal(merged[0].isOpenAccess, true);

  const driveLinked = mergePapersWithDriveAndLocal([samplePaper], [], {
    'pdf-1': {
      driveFileId: 'drv-1',
      name: 'A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026.pdf',
      updatedAt: '2026-02-01T00:00:00.000Z',
    },
  });
  assert.equal(driveLinked[0].localPdfId, 'pdf-1');
  assert.equal(driveLinked[0].isOpenAccess, true);
});

test('isRemoteNewer compares ISO timestamps accurately', () => {
  assert.equal(isRemoteNewer('2026-05-01T12:00:00.000Z', '2026-05-01T11:00:00.000Z'), true);
  assert.equal(isRemoteNewer('2026-05-01T11:00:00.000Z', '2026-05-01T12:00:00.000Z'), false);
  assert.equal(isRemoteNewer('2026-05-01T11:00:00.000Z', null), true);
  assert.equal(isRemoteNewer(null, '2026-05-01T11:00:00.000Z'), false);
});
