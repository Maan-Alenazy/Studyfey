import { db } from '../db';
import type { Deck, Flashcard, Note } from '../types';

export interface SharedStudyPackCard {
  front: string;
  back: string;
}

export interface SharedStudyPack {
  version: 1;
  slug: string;
  title: string;
  createdAt: number;
  note?: {
    title: string;
    content: string;
    tags: string[];
  };
  deck?: {
    title: string;
    description: string;
    cards: SharedStudyPackCard[];
  };
}

const LOCAL_PACKS_KEY = 'studyfey_shared_packs_v1';

interface CompactPackPayload {
  v: 1;
  s: string;
  t: string;
  c: number;
  n?: { t: string; b: string; g?: string[] };
  d?: { t: string; desc?: string; cards: Array<[string, string]> };
}

export function createPackSlug(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const rand = Math.random().toString(36).slice(2, 7);
  return `${base || 'study-pack'}-${rand}`;
}

function utf8ToBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlToUtf8(b64url: string): string {
  const padded =
    b64url.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((b64url.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeStudyPackPayload(pack: SharedStudyPack): string {
  const compact: CompactPackPayload = {
    v: 1,
    s: pack.slug,
    t: pack.title,
    c: pack.createdAt,
    ...(pack.note
      ? {
          n: {
            t: pack.note.title,
            b: pack.note.content,
            ...(pack.note.tags.length > 0 ? { g: pack.note.tags } : {}),
          },
        }
      : {}),
    ...(pack.deck
      ? {
          d: {
            t: pack.deck.title,
            ...(pack.deck.description ? { desc: pack.deck.description } : {}),
            cards: pack.deck.cards.map((card) => [card.front, card.back]),
          },
        }
      : {}),
  };
  return utf8ToBase64Url(JSON.stringify(compact));
}

export function decodeStudyPackPayload(encoded: string): SharedStudyPack | null {
  try {
    const json = base64UrlToUtf8(encoded.trim());
    const parsed = JSON.parse(json) as CompactPackPayload;
    if (!parsed || parsed.v !== 1 || !parsed.s || !parsed.t) return null;
    return {
      version: 1,
      slug: parsed.s,
      title: parsed.t,
      createdAt: parsed.c || Date.now(),
      ...(parsed.n
        ? {
            note: {
              title: parsed.n.t || parsed.t,
              content: parsed.n.b || '',
              tags: Array.isArray(parsed.n.g) ? parsed.n.g : [],
            },
          }
        : {}),
      ...(parsed.d
        ? {
            deck: {
              title: parsed.d.t || parsed.t,
              description: parsed.d.desc || '',
              cards: Array.isArray(parsed.d.cards)
                ? parsed.d.cards
                    .filter((row) => Array.isArray(row) && row.length >= 2)
                    .map(([front, back]) => ({
                      front: String(front ?? ''),
                      back: String(back ?? ''),
                    }))
                : [],
            },
          }
        : {}),
    };
  } catch {
    return null;
  }
}

function loadLocalPacksMap(): Record<string, SharedStudyPack> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_PACKS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveSharedStudyPackLocally(pack: SharedStudyPack): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const map = loadLocalPacksMap();
    map[pack.slug] = pack;
    // Keep up to 40 most recent packs in local registry
    const entries = Object.entries(map)
      .sort((a, b) => (b[1]?.createdAt || 0) - (a[1]?.createdAt || 0))
      .slice(0, 40);
    localStorage.setItem(LOCAL_PACKS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore quota errors
  }
}

export function getSharedStudyPackLocally(slug: string): SharedStudyPack | null {
  const map = loadLocalPacksMap();
  return map[slug] || null;
}

/**
 * Builds a shareable offline-first link `/s/:slug#p=<payload>` that works across devices
 * without any server AND works inside local file/WebView contexts via `#/s/:slug?p=<payload>`.
 */
export function buildShareableStudyPackUrl(pack: SharedStudyPack): string {
  saveSharedStudyPackLocally(pack);
  const encoded = encodeStudyPackPayload(pack);

  if (typeof window === 'undefined') {
    return `/s/${encodeURIComponent(pack.slug)}#p=${encoded}`;
  }

  const origin = window.location.origin;
  const isHttp = origin.startsWith('http://') || origin.startsWith('https://');
  if (isHttp) {
    return `${origin}/s/${encodeURIComponent(pack.slug)}#p=${encoded}`;
  }
  // File / Capacitor / WebView fallback uses hash route
  const baseHref = window.location.href.split('#')[0];
  return `${baseHref}#/s/${encodeURIComponent(pack.slug)}?p=${encoded}`;
}

export interface ResolvedShareRoute {
  slug: string;
  pack: SharedStudyPack | null;
}

/**
 * Checks window.location for either `/s/:slug` or `#/s/:slug` routes.
 * Returns null if the user is on the normal StudyFey app route.
 */
export function resolveCurrentShareRoute(): ResolvedShareRoute | null {
  if (typeof window === 'undefined') return null;

  const pathname = window.location.pathname || '';
  const search = window.location.search || '';
  const hash = window.location.hash || '';

  // Case 1: Pathname `/s/:slug` (with payload in `#p=...` or `?p=...`)
  const pathMatch = pathname.match(/^\/s\/([^/?#]+)\/?$/);
  if (pathMatch && pathMatch[1]) {
    const slug = decodeURIComponent(pathMatch[1]);
    const searchParams = new URLSearchParams(search);
    const hashQuery = hash.startsWith('#') ? hash.slice(1) : hash;
    const hashParams = new URLSearchParams(hashQuery);
    const encoded = hashParams.get('p') || searchParams.get('p');
    const pack =
      (encoded ? decodeStudyPackPayload(encoded) : null) ||
      getSharedStudyPackLocally(slug);
    return { slug, pack };
  }

  // Case 2: Hash route `#/s/:slug` or `#/s/:slug?p=...`
  const hashMatch = hash.match(/^#\/?s\/([^?#]+)(?:\?(.*))?$/);
  if (hashMatch && hashMatch[1]) {
    const slug = decodeURIComponent(hashMatch[1]);
    const hashParams = new URLSearchParams(hashMatch[2] || '');
    const encoded = hashParams.get('p');
    const pack =
      (encoded ? decodeStudyPackPayload(encoded) : null) ||
      getSharedStudyPackLocally(slug);
    return { slug, pack };
  }

  return null;
}

export function clearShareRouteFromBrowserUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    const isHttp =
      window.location.origin.startsWith('http://') ||
      window.location.origin.startsWith('https://');
    if (isHttp) {
      window.history.replaceState(null, '', '/');
    } else {
      window.location.hash = '';
    }
  } catch {
    window.location.hash = '';
  }
}

export interface ClonedPackResult {
  noteId?: string;
  deckId?: string;
  cardCount: number;
}

/**
 * Clones a Shared Study Pack (summary note + flashcard deck) directly into the recipient's local IndexedDB.
 */
export async function cloneStudyPackToDb(
  pack: SharedStudyPack
): Promise<ClonedPackResult> {
  const now = Date.now();
  const suffix = Math.random().toString(36).slice(2, 7);
  let noteId: string | undefined;
  let deckId: string | undefined;
  let cardCount = 0;

  await db.transaction('rw', [db.notes, db.decks, db.cards], async () => {
    if (pack.note) {
      noteId = `note-shared-${now}-${suffix}`;
      const clonedNote: Note = {
        id: noteId,
        folderId: null,
        title: pack.note.title || pack.title,
        content: pack.note.content,
        paperType: 'lined',
        canvasMode: 'infinite',
        pageCount: 1,
        pageSize: 'a4',
        pageBackground: 'dark',
        tags: Array.from(new Set([...(pack.note.tags || []), 'Shared Pack'])),
        createdAt: now,
        updatedAt: now,
      };
      await db.notes.put(clonedNote);
    }

    if (pack.deck && pack.deck.cards.length > 0) {
      deckId = `deck-shared-${now}-${suffix}`;
      const clonedDeck: Deck = {
        id: deckId,
        title: pack.deck.title || pack.title,
        description:
          pack.deck.description || `Cloned from shared Study Pack: ${pack.title}`,
        createdAt: now,
      };
      await db.decks.put(clonedDeck);

      const cards: Flashcard[] = pack.deck.cards.map((item, idx) => ({
        id: `card-shared-${now}-${suffix}-${idx}`,
        deckId: deckId!,
        noteId,
        front: item.front,
        back: item.back,
        interval: 1,
        repetition: 0,
        efactor: 2.5,
        dueDate: now - 1000,
      }));
      await db.cards.bulkPut(cards);
      cardCount = cards.length;
    }
  });

  return { noteId, deckId, cardCount };
}
