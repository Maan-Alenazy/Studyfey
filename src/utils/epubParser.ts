import JSZip from 'jszip';

export interface EpubChapter {
  index: number;
  id: string;
  href: string;
  title: string;
  html: string;
}

export interface EpubTocItem {
  id: string;
  label: string;
  chapterIndex: number;
  fragment?: string;
  depth: number;
}

export interface ParsedEpub {
  title: string;
  author: string;
  chapters: EpubChapter[];
  toc: EpubTocItem[];
}

const epubCache = new Map<string, ParsedEpub>();

export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getDirname(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx >= 0 ? filePath.slice(0, idx + 1) : '';
}

function resolveZipPath(baseDir: string, relativePath: string): string {
  const cleanRel = decodeURIComponent(relativePath.split('#')[0].split('?')[0]).trim();
  if (!cleanRel) return '';
  if (cleanRel.startsWith('/')) {
    return cleanRel.replace(/^\/+/, '');
  }
  const stack = baseDir.split('/').filter(Boolean);
  for (const part of cleanRel.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

function findZipFile(zip: JSZip, targetPath: string): JSZip.JSZipObject | null {
  const direct = zip.file(targetPath);
  if (direct) return direct;
  const normalized = targetPath.toLowerCase();
  for (const key of Object.keys(zip.files)) {
    if (key.toLowerCase() === normalized && !zip.files[key].dir) {
      return zip.files[key];
    }
  }
  return null;
}

function inferImageMimeType(path: string, fallback = 'image/png'): string {
  const ext = path.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    default:
      return fallback;
  }
}

async function sanitizeAndHydrateChapterHtml(
  rawXhtml: string,
  chapterPath: string,
  zip: JSZip,
  mediaTypeByPath: Map<string, string>
): Promise<{ html: string; headingTitle: string }> {
  const parser = new DOMParser();
  let doc = parser.parseFromString(rawXhtml, 'application/xhtml+xml');
  if (doc.querySelector('parsererror')) {
    doc = parser.parseFromString(rawXhtml, 'text/html');
  }

  const headTitle = doc.querySelector('title')?.textContent?.trim() || '';
  const body = doc.body || doc.documentElement;
  if (!body) {
    return { html: '<p></p>', headingTitle: headTitle };
  }

  // Strip potentially unsafe or layout-breaking tags
  body
    .querySelectorAll('script, style, iframe, object, embed, link, meta, base')
    .forEach((el) => el.remove());

  const chapterDir = getDirname(chapterPath);
  const allElements = Array.from(body.querySelectorAll('*'));

  for (const el of allElements) {
    // Remove inline event handlers & javascript: URLs
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (
        (name === 'href' || name === 'src' || name === 'xlink:href') &&
        attr.value.trim().toLowerCase().startsWith('javascript:')
      ) {
        el.removeAttribute(attr.name);
      }
    }

    // Inline relative images from EPUB archive so offline images render reliably
    const tag = el.tagName.toLowerCase();
    if (tag === 'img' || tag === 'image') {
      const attrName = el.hasAttribute('src')
        ? 'src'
        : el.hasAttribute('xlink:href')
        ? 'xlink:href'
        : el.hasAttribute('href')
        ? 'href'
        : null;
      if (attrName) {
        const rawSrc = el.getAttribute(attrName) || '';
        if (rawSrc && !rawSrc.startsWith('data:') && !rawSrc.startsWith('http')) {
          const resolved = resolveZipPath(chapterDir, rawSrc);
          const zipObj = findZipFile(zip, resolved);
          if (zipObj) {
            try {
              const b64 = await zipObj.async('base64');
              const mime =
                mediaTypeByPath.get(resolved) || inferImageMimeType(resolved);
              el.setAttribute(attrName === 'src' ? 'src' : attrName, `data:${mime};base64,${b64}`);
            } catch {
              // skip broken image
            }
          }
        }
      }
    }

    // Preserve internal chapter links safely via data attribute
    if (tag === 'a') {
      const href = el.getAttribute('href') || '';
      if (href && !href.startsWith('http') && !href.startsWith('mailto:')) {
        el.setAttribute('data-epub-href', href);
        el.removeAttribute('href');
        el.setAttribute('role', 'button');
      } else if (href.startsWith('http')) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer');
      }
    }
  }

  const firstHeading =
    body.querySelector('h1, h2, h3')?.textContent?.trim() || headTitle || '';

  return {
    html: body.innerHTML || '<p></p>',
    headingTitle: firstHeading.replace(/\s+/g, ' ').slice(0, 100),
  };
}

function parseNavToc(
  navXml: string,
  navPath: string,
  chapterIndexByPath: Map<string, number>
): EpubTocItem[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(navXml, 'text/html');
  const navEl =
    doc.querySelector('nav[epub\\:type="toc"], nav[type="toc"]') ||
    doc.querySelector('nav');
  if (!navEl) return [];

  const navDir = getDirname(navPath);
  const items: EpubTocItem[] = [];
  let counter = 0;

  const walkList = (listEl: Element, depth: number) => {
    for (const child of Array.from(listEl.children)) {
      if (child.tagName.toLowerCase() !== 'li') continue;
      const anchor = child.querySelector(':scope > a, :scope > span > a');
      if (anchor) {
        const label = anchor.textContent?.replace(/\s+/g, ' ').trim() || '';
        const href = anchor.getAttribute('href') || '';
        const [rawFile, fragment] = href.split('#');
        const resolvedPath = rawFile
          ? resolveZipPath(navDir, rawFile)
          : navPath;
        const chapterIdx = chapterIndexByPath.get(resolvedPath);
        if (label && chapterIdx !== undefined) {
          items.push({
            id: `toc-nav-${counter++}`,
            label,
            chapterIndex: chapterIdx,
            fragment,
            depth,
          });
        }
      }
      const nested = child.querySelector(':scope > ol, :scope > ul');
      if (nested) walkList(nested, depth + 1);
    }
  };

  const rootList = navEl.querySelector('ol, ul');
  if (rootList) walkList(rootList, 0);
  return items;
}

function parseNcxToc(
  ncxXml: string,
  ncxPath: string,
  chapterIndexByPath: Map<string, number>
): EpubTocItem[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(ncxXml, 'application/xml');
  const navMap = doc.querySelector('navMap');
  if (!navMap) return [];

  const ncxDir = getDirname(ncxPath);
  const items: EpubTocItem[] = [];
  let counter = 0;

  const walkNavPoint = (node: Element, depth: number) => {
    const label =
      node.querySelector(':scope > navLabel > text')?.textContent?.replace(/\s+/g, ' ').trim() ||
      '';
    const src = node.querySelector(':scope > content')?.getAttribute('src') || '';
    const [rawFile, fragment] = src.split('#');
    const resolvedPath = rawFile ? resolveZipPath(ncxDir, rawFile) : '';
    const chapterIdx = chapterIndexByPath.get(resolvedPath);

    if (label && chapterIdx !== undefined) {
      items.push({
        id: `toc-ncx-${counter++}`,
        label,
        chapterIndex: chapterIdx,
        fragment,
        depth,
      });
    }

    const nestedPoints = Array.from(node.children).filter(
      (c) => c.tagName.toLowerCase() === 'navpoint'
    );
    for (const child of nestedPoints) {
      walkNavPoint(child, depth + 1);
    }
  };

  for (const child of Array.from(navMap.children)) {
    if (child.tagName.toLowerCase() === 'navpoint') {
      walkNavPoint(child, 0);
    }
  }

  return items;
}

export async function parseEpubFromBlob(
  blob: Blob,
  cacheKey?: string
): Promise<ParsedEpub> {
  if (cacheKey && epubCache.has(cacheKey)) {
    return epubCache.get(cacheKey)!;
  }
  const buffer = await blob.arrayBuffer();
  return parseEpubFromBytes(new Uint8Array(buffer), cacheKey);
}

export async function parseEpubFromDataUrl(
  dataUrl: string,
  cacheKey?: string
): Promise<ParsedEpub> {
  if (cacheKey && epubCache.has(cacheKey)) {
    return epubCache.get(cacheKey)!;
  }

  const bytes = dataUrlToUint8Array(dataUrl);
  return parseEpubFromBytes(bytes, cacheKey);
}

async function parseEpubFromBytes(
  bytes: Uint8Array,
  cacheKey?: string
): Promise<ParsedEpub> {
  const zip = await JSZip.loadAsync(bytes);

  // 1. Locate OPF package file via META-INF/container.xml
  let opfPath = '';
  const containerFile = findZipFile(zip, 'META-INF/container.xml');
  if (containerFile) {
    const containerXml = await containerFile.async('text');
    const containerDoc = new DOMParser().parseFromString(containerXml, 'application/xml');
    const rootfile = containerDoc.querySelector('rootfile');
    opfPath = rootfile?.getAttribute('full-path') || '';
  }
  if (!opfPath) {
    opfPath =
      Object.keys(zip.files).find((k) => k.toLowerCase().endsWith('.opf')) || '';
  }
  if (!opfPath) {
    throw new Error('Invalid EPUB: missing OPF package manifest.');
  }

  const opfFile = findZipFile(zip, opfPath);
  if (!opfFile) {
    throw new Error(`Invalid EPUB: cannot read ${opfPath}.`);
  }

  const opfDir = getDirname(opfPath);
  const opfXml = await opfFile.async('text');
  const opfDoc = new DOMParser().parseFromString(opfXml, 'application/xml');

  const titleEl =
    opfDoc.querySelector('metadata title') ||
    opfDoc.getElementsByTagName('dc:title')[0] ||
    opfDoc.getElementsByTagName('title')[0];
  const creatorEl =
    opfDoc.querySelector('metadata creator') ||
    opfDoc.getElementsByTagName('dc:creator')[0] ||
    opfDoc.getElementsByTagName('creator')[0];

  const bookTitle = titleEl?.textContent?.trim() || 'Untitled EPUB';
  const bookAuthor = creatorEl?.textContent?.trim() || '';

  // 2. Build manifest lookup
  const manifestById = new Map<
    string,
    { path: string; mediaType: string; properties: string }
  >();
  const mediaTypeByPath = new Map<string, string>();
  let navPath = '';
  let ncxPath = '';

  const manifestItems = Array.from(opfDoc.querySelectorAll('manifest > item'));
  for (const item of manifestItems) {
    const id = item.getAttribute('id') || '';
    const href = item.getAttribute('href') || '';
    const mediaType = item.getAttribute('media-type') || '';
    const properties = item.getAttribute('properties') || '';
    const fullPath = resolveZipPath(opfDir, href);
    if (id && fullPath) {
      manifestById.set(id, { path: fullPath, mediaType, properties });
      mediaTypeByPath.set(fullPath, mediaType);
    }
    if (properties.split(/\s+/).includes('nav')) {
      navPath = fullPath;
    }
    if (mediaType === 'application/x-dtbncx+xml') {
      ncxPath = fullPath;
    }
  }

  // 3. Build spine chapter list
  const spineEl = opfDoc.querySelector('spine');
  const tocId = spineEl?.getAttribute('toc');
  if (!ncxPath && tocId && manifestById.has(tocId)) {
    ncxPath = manifestById.get(tocId)!.path;
  }

  const spineRefs = Array.from(opfDoc.querySelectorAll('spine > itemref'));
  const chapters: EpubChapter[] = [];
  const chapterIndexByPath = new Map<string, number>();

  for (const ref of spineRefs) {
    const idref = ref.getAttribute('idref') || '';
    const item = manifestById.get(idref);
    if (!item) continue;

    const zipChapter = findZipFile(zip, item.path);
    if (!zipChapter) continue;

    const rawXhtml = await zipChapter.async('text');
    const { html, headingTitle } = await sanitizeAndHydrateChapterHtml(
      rawXhtml,
      item.path,
      zip,
      mediaTypeByPath
    );

    const idx = chapters.length;
    chapterIndexByPath.set(item.path, idx);
    chapters.push({
      index: idx,
      id: idref,
      href: item.path,
      title: headingTitle || `Section ${idx + 1}`,
      html,
    });
  }

  // 4. Parse Table of Contents (EPUB3 Nav -> NCX -> Spine fallback)
  let toc: EpubTocItem[] = [];
  if (navPath) {
    const navFile = findZipFile(zip, navPath);
    if (navFile) {
      toc = parseNavToc(await navFile.async('text'), navPath, chapterIndexByPath);
    }
  }
  if (toc.length === 0 && ncxPath) {
    const ncxFile = findZipFile(zip, ncxPath);
    if (ncxFile) {
      toc = parseNcxToc(await ncxFile.async('text'), ncxPath, chapterIndexByPath);
    }
  }
  if (toc.length === 0) {
    toc = chapters.map((ch, idx) => ({
      id: `toc-spine-${idx}`,
      label: ch.title || `Chapter ${idx + 1}`,
      chapterIndex: idx,
      depth: 0,
    }));
  } else {
    // Upgrade chapter titles from TOC labels where available
    for (const tocItem of toc) {
      if (
        chapters[tocItem.chapterIndex] &&
        chapters[tocItem.chapterIndex].title.startsWith('Section ')
      ) {
        chapters[tocItem.chapterIndex].title = tocItem.label;
      }
    }
  }

  const parsed: ParsedEpub = {
    title: bookTitle,
    author: bookAuthor,
    chapters,
    toc,
  };

  if (cacheKey) {
    epubCache.set(cacheKey, parsed);
  }
  return parsed;
}
