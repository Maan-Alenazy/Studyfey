import JSZip from 'jszip';
import { getFlashcardMediaBlob } from '../db/flashcardMediaDb';
import { getMediaBlob, mediaExtensionFromMime } from './mediaStore';
import type { Deck, Flashcard } from '../types';
import { loadSqlJsOffline } from './apkgImporter';
import { State } from './fsrs';
import { saveBlobToDevice } from './nativeBridge';

function sanitizeApkgFileBase(title: string): string {
  const cleaned = (title || 'StudyFey_Deck')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return cleaned || 'StudyFey_Deck';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Converts StudyFey Markdown + KaTeX text into clean Anki-compatible HTML
 * (converting $$...$$ and $...$ into Anki MathJax \[...\] and \(...\)).
 */
function markdownToAnkiHtml(raw: string): string {
  if (!raw) return '';
  let html = escapeHtml(raw.replace(/\r\n/g, '\n'));
  // Convert KaTeX block & inline math to Anki MathJax delimiters
  html = html.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => `\\[${expr.trim()}\\]`);
  html = html.replace(/\$([^$\n]+?)\$/g, (_, expr) => `\\(${expr.trim()}\\)`);
  // Basic inline formatting
  html = html.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  html = html.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '<i>$1</i>');
  html = html.replace(/`([^`\n]+?)`/g, '<code>$1</code>');
  html = html.replace(/\n/g, '<br>');
  return html;
}

/**
 * Computes a deterministic 32-bit unsigned integer checksum for Anki's notes.csum column.
 */
function computeAnkiCsum(plainFront: string): number {
  const stripped = plainFront.replace(/<[^>]+>/g, '').trim();
  let hash = 2166136261;
  for (let i = 0; i < stripped.length; i++) {
    hash ^= stripped.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function makeAnkiGuid(seed: string, index: number): string {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+,-./:;<=>?@[]^_`{|}~';
  let h1 = 0x811c9dc5 ^ index;
  let h2 = 0x01000193 ^ (index * 31);
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ (c + i), 2246822519);
  }
  let out = '';
  let v = ((h1 >>> 0) * 4294967296) + (h2 >>> 0);
  for (let i = 0; i < 10; i++) {
    out += chars[Math.floor(v) % chars.length];
    v = Math.floor(v / chars.length) + i * 17 + 3;
  }
  return out;
}

function extensionFromMime(mimeType: string): string {
  const clean = (mimeType || '').toLowerCase().split(';')[0].trim();
  if (clean === 'image/jpeg' || clean === 'image/jpg') return 'jpg';
  if (clean === 'image/webp') return 'webp';
  if (clean === 'image/gif') return 'gif';
  if (clean === 'image/svg+xml') return 'svg';
  return 'png';
}

async function resolveCardImageBytes(
  imageId?: string,
  legacyDataUrl?: string
): Promise<{ bytes: Uint8Array; ext: string } | null> {
  if (imageId) {
    try {
      const record = await getFlashcardMediaBlob(imageId);
      if (record && record.blob) {
        const buf = await record.blob.arrayBuffer();
        return {
          bytes: new Uint8Array(buf),
          ext: extensionFromMime(record.mimeType || record.blob.type),
        };
      }
    } catch {
      // fall through to legacy data URL
    }
  }

  if (legacyDataUrl && legacyDataUrl.startsWith('data:')) {
    try {
      const response = await fetch(legacyDataUrl);
      if (response.ok) {
        const blob = await response.blob();
        const buf = await blob.arrayBuffer();
        return {
          bytes: new Uint8Array(buf),
          ext: extensionFromMime(blob.type),
        };
      }
    } catch {
      // ignore corrupted legacy image
    }
  }

  return null;
}

async function resolveCardAudioBytes(
  audioId?: string
): Promise<{ bytes: Uint8Array; ext: string } | null> {
  if (!audioId) return null;
  try {
    const record = await getMediaBlob(audioId);
    if (record && record.blob) {
      const buf = await record.blob.arrayBuffer();
      return {
        bytes: new Uint8Array(buf),
        ext: mediaExtensionFromMime(record.mimeType || record.blob.type, 'audio'),
      };
    }
  } catch {
    // ignore missing audio blob
  }
  return null;
}

function createAnkiSchema(sqlDb: { run: (sql: string) => void }): void {
  sqlDb.run(`
    CREATE TABLE col (
      id integer primary key,
      crt integer not null,
      mod integer not null,
      scm integer not null,
      ver integer not null,
      dty integer not null,
      usn integer not null,
      ls integer not null,
      conf text not null,
      models text not null,
      decks text not null,
      dconf text not null,
      tags text not null
    );
    CREATE TABLE notes (
      id integer primary key,
      guid text not null,
      mid integer not null,
      mod integer not null,
      usn integer not null,
      tags text not null,
      flds text not null,
      sfld integer not null,
      csum integer not null,
      flags integer not null,
      data text not null
    );
    CREATE TABLE cards (
      id integer primary key,
      nid integer not null,
      did integer not null,
      ord integer not null,
      mod integer not null,
      usn integer not null,
      type integer not null,
      queue integer not null,
      due integer not null,
      ivl integer not null,
      factor integer not null,
      reps integer not null,
      lapses integer not null,
      left integer not null,
      odue integer not null,
      odid integer not null,
      flags integer not null,
      data text not null
    );
    CREATE TABLE revlog (
      id integer primary key,
      cid integer not null,
      usn integer not null,
      ease integer not null,
      ivl integer not null,
      lastIvl integer not null,
      factor integer not null,
      time integer not null,
      type integer not null
    );
    CREATE TABLE graves (
      usn integer not null,
      oid integer not null,
      type integer not null
    );
    CREATE INDEX ix_notes_usn ON notes (usn);
    CREATE INDEX ix_cards_usn ON cards (usn);
    CREATE INDEX ix_revlog_usn ON revlog (usn);
    CREATE INDEX ix_cards_nid ON cards (nid);
    CREATE INDEX ix_cards_sched ON cards (did, queue, due);
    CREATE INDEX ix_revlog_cid ON revlog (cid);
    CREATE INDEX ix_notes_csum ON notes (csum);
  `);
}

function mapCardSchedulingToAnki(
  card: Flashcard,
  collectionStartSec: number,
  orderIndex: number
): {
  type: number;
  queue: number;
  due: number;
  ivl: number;
  factor: number;
  reps: number;
  lapses: number;
  left: number;
} {
  const fsrs = card.fsrs;
  if (!fsrs || fsrs.state === State.New) {
    return {
      type: 0,
      queue: 0,
      due: orderIndex + 1,
      ivl: 0,
      factor: 2500,
      reps: 0,
      lapses: 0,
      left: 0,
    };
  }

  const reps = Math.max(0, Math.round(fsrs.reps || 0));
  const lapses = Math.max(0, Math.round(fsrs.lapses || 0));

  if (fsrs.state === State.Learning || fsrs.state === State.Relearning) {
    const dueSec = Math.max(
      Math.floor(Date.now() / 1000),
      Math.floor((fsrs.due || Date.now()) / 1000)
    );
    return {
      type: fsrs.state === State.Relearning ? 3 : 1,
      queue: 1,
      due: dueSec,
      ivl: 0,
      factor: 2500,
      reps,
      lapses,
      left: 1001,
    };
  }

  // Review state: due is day offset relative to collection creation day
  const dueSec = Math.floor((fsrs.due || Date.now()) / 1000);
  const dueDayOffset = Math.max(0, Math.round((dueSec - collectionStartSec) / 86400));
  const ivlDays = Math.max(1, Math.round(fsrs.scheduled_days || card.interval || 1));

  return {
    type: 2,
    queue: 2,
    due: dueDayOffset,
    ivl: ivlDays,
    factor: 2500,
    reps,
    lapses,
    left: 0,
  };
}

async function buildAnkiApkgBlob(
  decksToExport: Deck[],
  cardsToExport: Flashcard[]
): Promise<{ blob: Blob; count: number }> {
  const SQL = await loadSqlJsOffline();
  const sqlDb = new SQL.Database();
  const zip = new JSZip();

  try {
    createAnkiSchema(sqlDb);

    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    // Align crt to start of today (UTC midnight) so Anki day offsets are consistent
    const crtSec = Math.floor(nowSec / 86400) * 86400;
    const modelId = 1700000000001;

    // Build Anki decks JSON (always include Default deck id "1")
    const decksJson: Record<string, Record<string, unknown>> = {
      '1': {
        id: 1,
        mod: nowSec,
        name: 'Default',
        usn: -1,
        lrnToday: [0, 0],
        revToday: [0, 0],
        newToday: [0, 0],
        timeToday: [0, 0],
        collapsed: false,
        browserCollapsed: false,
        desc: '',
        dyn: 0,
        conf: 1,
        extendNew: 0,
        extendRev: 0,
      },
    };

    const deckIdMap = new Map<string, number>();
    let nextDeckNumericId = nowMs;

    for (const deck of decksToExport) {
      nextDeckNumericId += 1;
      const numericId = nextDeckNumericId;
      deckIdMap.set(deck.id, numericId);
      decksJson[String(numericId)] = {
        id: numericId,
        mod: nowSec,
        name: (deck.title || 'StudyFey Deck').trim(),
        usn: -1,
        lrnToday: [0, 0],
        revToday: [0, 0],
        newToday: [0, 0],
        timeToday: [0, 0],
        collapsed: false,
        browserCollapsed: false,
        desc: deck.description || '',
        dyn: 0,
        conf: 1,
        extendNew: 0,
        extendRev: 0,
      };
    }

    const primaryDeckNumericId =
      decksToExport.length > 0 ? deckIdMap.get(decksToExport[0].id) ?? 1 : 1;

    const modelsJson: Record<string, Record<string, unknown>> = {
      [String(modelId)]: {
        id: modelId,
        name: 'Basic (StudyFey)',
        type: 0,
        mod: nowSec,
        usn: -1,
        sortf: 0,
        did: primaryDeckNumericId,
        tmpls: [
          {
            name: 'Card 1',
            ord: 0,
            qfmt: '{{Front}}',
            afmt: '{{FrontSide}}<hr id=answer>{{Back}}',
            bqfmt: '',
            bafmt: '',
            did: null,
            bfont: '',
            bsize: 0,
          },
        ],
        flds: [
          {
            name: 'Front',
            ord: 0,
            sticky: false,
            rtl: false,
            font: 'Arial',
            size: 20,
            media: [],
          },
          {
            name: 'Back',
            ord: 1,
            sticky: false,
            rtl: false,
            font: 'Arial',
            size: 20,
            media: [],
          },
        ],
        css: '.card { font-family: arial; font-size: 20px; text-align: center; color: black; background-color: white; } img { max-width: 100%; height: auto; }',
        latexPre:
          '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n',
        latexPost: '\\end{document}',
        latexsvg: false,
        req: [[0, 'any', [0]]],
      },
    };

    const confJson = {
      nextPos: cardsToExport.length + 1,
      estTimes: true,
      activeDecks: [primaryDeckNumericId],
      sortType: 'noteFld',
      timeLim: 0,
      sortBackwards: false,
      addToCur: true,
      curDeck: primaryDeckNumericId,
      newBury: true,
      newSpread: 0,
      dueCounts: true,
      curModel: String(modelId),
      collapseTime: 1200,
    };

    const dconfJson = {
      '1': {
        id: 1,
        mod: 0,
        name: 'Default',
        usn: 0,
        maxTaken: 60,
        autoplay: true,
        timer: 0,
        replayq: true,
        new: {
          bury: true,
          delays: [1, 10],
          initialFactor: 2500,
          ints: [1, 4, 7],
          order: 1,
          perDay: 20,
        },
        rev: {
          bury: true,
          ease4: 1.3,
          fuzz: 0.05,
          ivlFct: 1,
          maxIvl: 36500,
          perDay: 200,
        },
        lapse: {
          delays: [10],
          leechAction: 0,
          leechFails: 8,
          minInt: 1,
          mult: 0,
        },
      },
    };

    sqlDb.run(
      `INSERT INTO col (id, crt, mod, scm, ver, dty, usn, ls, conf, models, decks, dconf, tags)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        1,
        crtSec,
        nowMs,
        nowMs,
        11,
        0,
        0,
        0,
        JSON.stringify(confJson),
        JSON.stringify(modelsJson),
        JSON.stringify(decksJson),
        JSON.stringify(dconfJson),
        '{}',
      ]
    );

    const mediaMap: Record<string, string> = {};
    let mediaCounter = 0;
    const baseNoteId = nowMs * 10;

    for (let i = 0; i < cardsToExport.length; i++) {
      const card = cardsToExport[i];
      const deckNumericId = deckIdMap.get(card.deckId) ?? primaryDeckNumericId;

      let frontHtml = markdownToAnkiHtml(card.front || '');
      let backHtml = markdownToAnkiHtml(card.back || '');

      const frontImg = await resolveCardImageBytes(card.frontImageId, card.frontImageDataUrl);
      if (frontImg) {
        const key = String(mediaCounter++);
        const mediaName = `studyfey_${key}.${frontImg.ext}`;
        mediaMap[key] = mediaName;
        zip.file(key, frontImg.bytes);
        frontHtml = frontHtml
          ? `<img src="${mediaName}"><br>${frontHtml}`
          : `<img src="${mediaName}">`;
      }

      const backImg = await resolveCardImageBytes(card.backImageId, card.backImageDataUrl);
      if (backImg) {
        const key = String(mediaCounter++);
        const mediaName = `studyfey_${key}.${backImg.ext}`;
        mediaMap[key] = mediaName;
        zip.file(key, backImg.bytes);
        backHtml = backHtml
          ? `<img src="${mediaName}"><br>${backHtml}`
          : `<img src="${mediaName}">`;
      }

      const frontAudio = await resolveCardAudioBytes(card.frontAudioId);
      if (frontAudio) {
        const key = String(mediaCounter++);
        const mediaName = `studyfey_audio_${key}.${frontAudio.ext}`;
        mediaMap[key] = mediaName;
        zip.file(key, frontAudio.bytes);
        frontHtml = frontHtml
          ? `${frontHtml}<br>[sound:${mediaName}]`
          : `[sound:${mediaName}]`;
      }

      const backAudio = await resolveCardAudioBytes(card.backAudioId);
      if (backAudio) {
        const key = String(mediaCounter++);
        const mediaName = `studyfey_audio_${key}.${backAudio.ext}`;
        mediaMap[key] = mediaName;
        zip.file(key, backAudio.bytes);
        backHtml = backHtml
          ? `${backHtml}<br>[sound:${mediaName}]`
          : `[sound:${mediaName}]`;
      }

      if (!frontHtml && !backHtml) continue;

      const noteId = baseNoteId + i * 2 + 1;
      const cardIdNum = baseNoteId + i * 2 + 2;
      const flds = `${frontHtml}\u001f${backHtml}`;
      const sfld = (card.front || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      const csum = computeAnkiCsum(card.front || frontHtml);
      const guid = makeAnkiGuid(card.id || `${noteId}`, i);

      sqlDb.run(
        `INSERT INTO notes (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [noteId, guid, modelId, nowSec, -1, ' studyfey ', flds, sfld, csum, 0, '']
      );

      const sched = mapCardSchedulingToAnki(card, crtSec, i);
      sqlDb.run(
        `INSERT INTO cards (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses, left, odue, odid, flags, data)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          cardIdNum,
          noteId,
          deckNumericId,
          0,
          nowSec,
          -1,
          sched.type,
          sched.queue,
          sched.due,
          sched.ivl,
          sched.factor,
          sched.reps,
          sched.lapses,
          sched.left,
          0,
          0,
          0,
          '',
        ]
      );
    }

    const sqliteBytes = sqlDb.export();
    zip.file('collection.anki2', sqliteBytes);
    zip.file('media', JSON.stringify(mediaMap));

    const zipBytes = await zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    const blob = new Blob([zipBytes.buffer as ArrayBuffer], {
      type: 'application/apkg',
    });

    return { blob, count: cardsToExport.length };
  } finally {
    sqlDb.close();
  }
}

/**
 * Exports a single StudyFey deck into a standard Anki `.apkg` archive (`[Deck_Name].apkg`)
 * compatible with Anki Desktop, AnkiDroid, and StudyFey.
 */
export async function exportDeckAsAnkiApkg(
  deck: Deck,
  deckCards: Flashcard[]
): Promise<{ saved: boolean; cancelled?: boolean; count: number; fileName: string }> {
  const { blob, count } = await buildAnkiApkgBlob([deck], deckCards);
  const fileName = `${sanitizeApkgFileBase(deck.title)}.apkg`;
  const saveRes = await saveBlobToDevice(blob, fileName);
  return {
    saved: saveRes.saved,
    cancelled: saveRes.cancelled,
    count,
    fileName,
  };
}

/**
 * Exports all StudyFey decks into a single standard Anki `.apkg` archive.
 */
export async function exportAllDecksAsAnkiApkg(
  decks: Deck[],
  allCards: Flashcard[]
): Promise<{ saved: boolean; cancelled?: boolean; count: number; fileName: string }> {
  const { blob, count } = await buildAnkiApkgBlob(decks, allCards);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const fileName = `StudyFey_All_Decks_${dateStamp}.apkg`;
  const saveRes = await saveBlobToDevice(blob, fileName);
  return {
    saved: saveRes.saved,
    cancelled: saveRes.cancelled,
    count,
    fileName,
  };
}
