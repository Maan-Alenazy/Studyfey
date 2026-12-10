#!/usr/bin/env node
/**
 * Post-cap-sync & pre-Gradle AndroidManifest.xml patcher for StudyFey.
 *
 * Ensures .MainActivity (android:exported="true") ALWAYS declares wildcard
 * VIEW / SEND intent-filters WITHOUT android:pathPattern so Samsung My Files
 * (which passes opaque content:// URIs with no file extension and generic
 * application/octet-stream or wildcard MIME types) always lists StudyFey in
 * Android's "Open with" and Share sheets.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const CANDIDATE_MANIFESTS = [
  path.join(ROOT_DIR, 'app', 'src', 'main', 'AndroidManifest.xml'),
  path.join(ROOT_DIR, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
];

const START_MARKER = '<!-- STUDYFEY_OPEN_WITH_FILTERS_START -->';
const END_MARKER = '<!-- STUDYFEY_OPEN_WITH_FILTERS_END -->';

const OPEN_WITH_INTENT_FILTERS = `            ${START_MARKER}
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:mimeType="*/*" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="*/*" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="*/*" />
            </intent-filter>
            ${END_MARKER}`;

const REQUIRED_AUDIO_PERMISSIONS = [
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
];

function ensureUsesPermissions(xml) {
  let updated = xml;
  const missing = REQUIRED_AUDIO_PERMISSIONS.filter(
    (perm) => !new RegExp(`android:name\\s*=\\s*"${perm.replace(/\./g, '\\.')}"`).test(updated)
  );
  if (missing.length === 0) return updated;

  const permLines = missing
    .map((perm) => `    <uses-permission android:name="${perm}" />`)
    .join('\n');

  if (/<uses-permission\b[^>]*\/>/.test(updated)) {
    updated = updated.replace(
      /(<uses-permission\b[^>]*\/>)(?![\s\S]*<uses-permission\b)/,
      `$1\n${permLines}`
    );
  } else {
    updated = updated.replace(/(<application\b)/, `${permLines}\n\n    $1`);
  }
  return updated;
}

function patchManifestContent(xml) {
  xml = ensureUsesPermissions(xml);

  // Match the <activity ... MainActivity ...> ... </activity> block
  const activityRegex =
    /(<activity\b[^>]*android:name="(?:[^"]*\.)?MainActivity"[^>]*>)([\s\S]*?)(<\/activity>)/;

  const match = xml.match(activityRegex);
  if (!match) {
    throw new Error('Could not locate .MainActivity <activity> block in AndroidManifest.xml');
  }

  let [fullMatch, openTag, innerContent, closeTag] = match;

  // Ensure android:exported="true" is set on MainActivity
  if (/android:exported\s*=/.test(openTag)) {
    openTag = openTag.replace(/android:exported\s*=\s*"[^"]*"/, 'android:exported="true"');
  } else {
    openTag = openTag.replace(/>$/, '\n            android:exported="true">');
  }

  // Strip any previously injected StudyFey open-with marker block
  const markerRegex = new RegExp(
    `[ \\t]*${START_MARKER}[\\s\\S]*?${END_MARKER}[ \\t]*\\r?\\n?`,
    'g'
  );
  innerContent = innerContent.replace(markerRegex, '');

  // Strip any legacy VIEW / SEND / SEND_MULTIPLE intent-filters (including any with pathPattern)
  // while keeping the MAIN/LAUNCHER intent-filter completely untouched.
  innerContent = innerContent.replace(
    /(?:[ \t]*<!--[^-]*?(?:Open with|Share to|Fallback)[\s\S]*?-->\r?\n)?[ \t]*<intent-filter\b[^>]*>[\s\S]*?<\/intent-filter>[ \t]*\r?\n?/g,
    (filterBlock) => {
      const isLauncher =
        filterBlock.includes('android.intent.action.MAIN') ||
        filterBlock.includes('android.intent.category.LAUNCHER');
      if (isLauncher) {
        return filterBlock;
      }
      const isFileHandler =
        filterBlock.includes('android.intent.action.VIEW') ||
        filterBlock.includes('android.intent.action.SEND') ||
        filterBlock.includes('android.intent.action.SEND_MULTIPLE') ||
        filterBlock.includes('android:pathPattern');
      return isFileHandler ? '' : filterBlock;
    }
  );

  // Clean excessive blank lines inside <activity>
  innerContent = innerContent.replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');

  const updatedActivity = `${openTag}${innerContent}\n\n${OPEN_WITH_INTENT_FILTERS}\n        ${closeTag}`;
  return xml.replace(fullMatch, updatedActivity);
}

let patchedCount = 0;

for (const manifestPath of CANDIDATE_MANIFESTS) {
  if (!fs.existsSync(manifestPath)) continue;
  const original = fs.readFileSync(manifestPath, 'utf8');
  const patched = patchManifestContent(original);

  if (patched.includes('android:pathPattern')) {
    throw new Error(`android:pathPattern was still detected in ${manifestPath} after patching.`);
  }

  if (patched !== original) {
    fs.writeFileSync(manifestPath, patched, 'utf8');
    console.log(`[patch-manifest] Patched ${path.relative(ROOT_DIR, manifestPath)}`);
  } else {
    console.log(`[patch-manifest] Up to date: ${path.relative(ROOT_DIR, manifestPath)}`);
  }
  patchedCount++;
}

if (patchedCount === 0) {
  console.warn('[patch-manifest] No AndroidManifest.xml files found to patch.');
}
