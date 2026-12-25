import type {
  LyricsLine,
  LyricsResult,
  Track,
  TranslationResult,
  TranslationSettings,
} from '../../shared/types';
import { XMLParser } from 'fast-xml-parser';
import { innertube } from './innertube';
import { parseLyrics, parseNext } from './ytm-parse';
import { settingsStore } from './store';
import { streams } from './streams';

export type ProviderName =
  | 'YouTube'
  | 'YouTubeSubtitle'
  | 'BetterLyrics'
  | 'Paxsenix'
  | 'LyricsPlus'
  | 'LrcLib'
  | 'KuGou'
  | 'Zemer';

interface ProviderOutput {
  provider: string;
  raw: string;
  synced: boolean;
  lines: LyricsLine[];
}

type LyricWord = NonNullable<LyricsLine['words']>[number];

/** Providers known to return real word boundaries rather than line timings. */
const WORD_CAPABLE_PROVIDERS = new Set<ProviderName>([
  'BetterLyrics',
  'LyricsPlus',
  'KuGou',
  'Zemer',
  'YouTubeSubtitle',
]);

/**
 * These providers match by title/artist and can return a different song with
 * the same name (e.g. "Tum Ho" resolving to "Tum Se Hi"). LrcLib matches the
 * exact duration and is used as the independent sanity check.
 */
const FUZZY_MATCH_PROVIDERS = new Set<ProviderName>([
  'BetterLyrics',
  'LyricsPlus',
  'KuGou',
  'Zemer',
]);
const VALIDATION_PROVIDERS = new Set<ProviderName>(['LrcLib']);

/**
 * These providers read the lyric track attached to the exact video being
 * played, so their timestamps line up with this audio even when a fuzzy
 * catalogue hits the same title from a different album/edit. When they are
 * synced they must win over a better-looking fuzzy match, otherwise the
 * highlighted line drifts for the whole song.
 */
const EXACT_TRACK_PROVIDERS = new Set<ProviderName>(['YouTube', 'YouTubeSubtitle']);

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/;

/** True when two adjacent word tokens need a visible space between them. */
function wordNeedsSpace(previous: string, next: string): boolean {
  if (!previous || !next) return false;
  if (/\s$/.test(previous) || /^\s/.test(next)) return false;
  // Punctuation attaches to the word before it; opening brackets attach after.
  if (/^[,.;:!?%)\]}\u2019\u201d]/.test(next)) return false;
  if (/[(\[{\u2018\u201c]$/.test(previous)) return false;
  // CJK scripts do not use inter-word spaces.
  if (CJK_RE.test(previous) || CJK_RE.test(next)) return false;
  return true;
}

/**
 * Word-level providers split a line into syllable tokens and rarely share a
 * boundary convention. Guessing from gaps or trailing spaces alone produces
 * garbage like "e nough" and "Ibeen". Every provider also ships the plain
 * line text, so the exact boundaries are derived from it by walking the
 * tokens against the text. Fall back to heuristics when they do not line up.
 */
function alignWordBoundaries(words: LyricWord[], text: string): boolean {
  let cursor = 0;
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    if (!word.text) return false;
    const found = text.indexOf(word.text, cursor);
    if (found === -1) return false;
    cursor = found + word.text.length;
    let end = cursor;
    while (end < text.length && text[end] === ' ') end++;
    word.space = index < words.length - 1 && end > cursor;
    cursor = end;
  }
  return true;
}

/** Normalise a syllable list against the plain line text. */
function normalizeWords(
  words: LyricWord[],
  rawText: string,
): { words: LyricWord[] | undefined; text: string } {
  const text = rawText.replace(/\s+/g, ' ').trim();
  const cleaned = words
    .map((word) => ({ ...word, text: String(word.text || '').replace(/\s+/g, ' ').trim() }))
    .filter((word) => word.text.length > 0);
  if (!cleaned.length) return { words: undefined, text };
  if (text && alignWordBoundaries(cleaned, text)) {
    return { words: cleaned, text };
  }
  // Fall back to heuristics: trust explicit space flags, else add spaces.
  const hasSignals = cleaned.some((word) => word.space === true);
  for (let index = 1; index < cleaned.length; index++) {
    const previous = cleaned[index - 1];
    previous.space = hasSignals
      ? Boolean(previous.space)
      : wordNeedsSpace(previous.text, cleaned[index].text);
  }
  return { words: cleaned, text: wordsToText(cleaned) };
}

function wordsToText(words: LyricWord[]): string {
  let out = '';
  for (let index = 0; index < words.length; index++) {
    if (index > 0 && words[index - 1].space) out += ' ';
    out += words[index].text;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function normalizeAgent(singer: string | undefined): string | undefined {
  const value = String(singer || '').trim();
  if (!value) return undefined;
  // Apple Music / AMLL use bare ids such as "v1", "bgm" — they are internal
  // identifiers, not names worth showing.
  if (/^(v\d+|bgm?|bg|background|duet)$/i.test(value)) return undefined;
  return value;
}

const API_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
};

async function fetchText(url: string, timeoutMs = 15000): Promise<string | null> {
  try {
    const response = await fetch(url, { headers: API_HEADERS, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

async function fetchJson<T = any>(url: string, timeoutMs = 15000): Promise<T | null> {
  const text = await fetchText(url, timeoutMs);
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function cleanTitle(title: string): string {
  return title
    // Metadata such as "(From \"Brahmastra\")" is common in YouTube Music
    // titles but rarely part of the lyric-provider catalogue entry.
    .replace(/\s*[\(\[]\s*(?:from|feat\.?|ft\.?|with)\b[^)\]]*[\)\]]/gi, '')
    .replace(/\s*[\(\[]\s*(?:official|video|audio|lyrics?|visuali[sz]er|hd|hq|4k|remaster|remix|live|acoustic|version|edit|extended|radio|clean|explicit)[^)\]]*[\)\]]/gi, '')
    .replace(/\s*[-|]\s*(?:from|official|video|audio|lyrics?|visuali[sz]er)\b.*$/gi, '')
    .replace(/\s*\(feat\..*?\)/gi, '')
    .replace(/\s*\(ft\..*?\)/gi, '')
    .replace(/\s*\b(feat|ft)\.\s.*$/gi, '')
    .replace(/\s*\([^)]*\b(19|20)\d{2}\b[^)]*\)/g, '')
    .trim();
}

function primaryArtist(track: Track): string {
  return (track.artists || []).map((a) => a.name).filter(Boolean)[0] || '';
}

function encode(value: string): string {
  return encodeURIComponent(value);
}

/** Token overlap of two metadata strings, tolerant of edition suffixes. */
function metadataOverlap(a: string, b: string): number {
  const left = tokenSet(cleanTitle(a));
  const right = tokenSet(cleanTitle(b));
  if (!left.size || !right.size) return 1;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

/**
 * Reject catalogue entries that clearly name a different song or artist.
 * Native/transliterated title pairs are left alone by skipping the check when
 * the two titles use unrelated scripts.
 */
function metadataCompatible(
  track: Track,
  meta: { title?: unknown; artist?: unknown },
): boolean {
  const title = String(meta.title || '').trim();
  const artist = String(meta.artist || '').trim();
  if (title) {
    const trackScript = dominantScript(cleanTitle(track.title));
    const metaScript = dominantScript(cleanTitle(title));
    const sameScript = !trackScript || !metaScript || trackScript === metaScript;
    if (sameScript && metadataOverlap(title, track.title) < 0.6) return false;
  }
  if (artist) {
    const trackArtistText = (track.artists || []).map((entry) => entry.name).join(', ');
    if (trackArtistText) {
      const trackScript = dominantScript(trackArtistText);
      const metaScript = dominantScript(artist);
      const sameScript = !trackScript || !metaScript || trackScript === metaScript;
      if (sameScript && metadataOverlap(artist, trackArtistText) < 0.5) return false;
    }
  }
  return true;
}

/** A provider's own track length must agree with the song being played. */
function durationMismatch(trackDuration: number, providerDuration?: number): boolean {
  if (!(trackDuration > 30) || !(providerDuration && providerDuration > 30)) return false;
  const allowed = Math.max(8, trackDuration * 0.05);
  return Math.abs(providerDuration - trackDuration) > allowed;
}

/** Duration helper for optional catalogue fields (absent means unknown). */
function durationMismatchFlag(trackDuration: number, providerDuration: unknown): boolean {
  const seconds = looseDuration(providerDuration);
  return durationMismatch(trackDuration, seconds);
}

/** Read the total duration embedded in a TTML document (usually on <body>). */
function ttmlDuration(raw: string): number | undefined {
  const match = (raw || '').match(
    /<(?:body|tt)\b[^>]*\b(?:dur|duration)\s*=\s*["']([^"']+)["']/i,
  );
  if (!match) return undefined;
  const seconds = timeToSeconds(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

/** Read duration values that providers express as seconds or `m:ss.fff`. */
function looseDuration(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined;
  const text = String(value ?? '').trim();
  if (!text) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    return seconds > 0 ? seconds : undefined;
  }
  if (/^\d+(?::\d+){1,2}(?:\.\d+)?$/.test(text)) {
    const seconds = timeToSeconds(text);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  }
  return undefined;
}

function lrcTime(minutes: string, seconds: string, fraction?: string): number {
  const frac = fraction ? Number(fraction.padEnd(3, '0')) / 1000 : 0;
  return Math.max(0, Number(minutes) * 60 + Number(seconds) + frac);
}

/** Parses LRC, including extended word and agent tags. */
export function parseLrc(raw: string): LyricsLine[] {
  const lines: LyricsLine[] = [];
  const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  const wordRe = /<([^<>|]+):(-?\d+(?:\.\d+)?):(-?\d+(?:\.\d+)?)(?::([01]))?>/g;
  // LRC `[offset:+ms]` means the lyrics should appear sooner: subtract it from
  // every stored timestamp. Adding it made highlights consistently late.
  const offsetMatch = (raw || '').match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offset = offsetMatch ? -(Number(offsetMatch[1]) / 1000) : 0;
  const sorted = (raw || '').replace(/\r\n/g, '\n').split('\n');
  for (const original of sorted) {
    const stamps: number[] = [];
    let match: RegExpExecArray | null;
    timeRe.lastIndex = 0;
    let lastIndex = 0;
    while ((match = timeRe.exec(original))) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fraction = match[3] ? Number(match[3].padEnd(3, '0')) : 0;
      stamps.push(Math.max(0, minutes * 60 + seconds + fraction / 1000 + offset));
      lastIndex = timeRe.lastIndex;
    }
    if (!stamps.length) continue;
    let text = original.slice(lastIndex).trim();
    if (/^\[[a-z]+:.*\]$/i.test(text)) continue;
    let agent: string | undefined;
    let background = false;
    const agentMatch = text.match(/^\{(?:agent:)?([^}]+)\}/);
    if (agentMatch) {
      if (/^(bg|background)$/i.test(agentMatch[1])) background = true;
      else agent = agentMatch[1];
      text = text.slice(agentMatch[0].length).trim();
    }
    if (text.startsWith('{bg}')) {
      background = true;
      text = text.slice(4).trim();
    }
    const words: NonNullable<LyricsLine['words']> = [];
    // Enhanced LRC uses <start><end>word pairs. Those are real word boundaries
    // and must be kept exactly instead of guessing from the line timestamp.
    const pairedRe =
      /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>\s*<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>([^<>]*)/g;
    // A2 single-tag form: <00:12.34>word <00:12.78>next. Each word starts at
    // its own tag and ends at the following tag (or the next line).
    const singleRe = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))>\s*([^<>]*)/g;
    const pairedMatches = Array.from(text.matchAll(pairedRe));
    if (pairedMatches.length) {
      for (let index = 0; index < pairedMatches.length; index += 1) {
        const match = pairedMatches[index];
        const start = Math.max(0, lrcTime(match[1], match[2], match[3]) + offset);
        const end = Math.max(0, lrcTime(match[4], match[5], match[6]) + offset);
        if (!(end > start)) continue;
        const at = match.index ?? 0;
        const gap =
          index === 0 ? '' : text.slice((pairedMatches[index - 1].index ?? 0) + pairedMatches[index - 1][0].length, at);
        words.push({ text: match[7], start, end, space: /\s/.test(gap) ? true : undefined });
      }
    } else {
      wordRe.lastIndex = 0;
      const wordMatches = Array.from(text.matchAll(wordRe));
      if (wordMatches.length) {
        for (let index = 0; index < wordMatches.length; index += 1) {
          const match = wordMatches[index];
          const start = Math.max(0, Number(match[2]) + offset);
          const end = Math.max(0, Number(match[3]) + offset);
          if (!(end > start)) continue;
          const at = match.index ?? 0;
          const gap = index === 0 ? '' : text.slice((wordMatches[index - 1].index ?? 0) + wordMatches[index - 1][0].length, at);
          words.push({ text: match[1], start, end, space: /\s/.test(gap) ? true : undefined });
        }
      } else {
        const singleMatches = Array.from(text.matchAll(singleRe));
        for (let index = 0; index < singleMatches.length; index += 1) {
          const match = singleMatches[index];
          const next = singleMatches[index + 1];
          const start = Math.max(0, lrcTime(match[1], match[2], match[3]) + offset);
          const nextStart = next ? Math.max(0, lrcTime(next[1], next[2], next[3]) + offset) : start + 0.8;
          const at = match.index ?? 0;
          const gap =
            index === 0 ? '' : text.slice((singleMatches[index - 1].index ?? 0) + singleMatches[index - 1][0].length, at);
          words.push({
            text: match[4],
            start,
            end: Math.max(start + 0.05, nextStart),
            space: /\s/.test(gap) ? true : undefined,
          });
        }
      }
    }
    const rawText = text.replace(pairedRe, '').replace(wordRe, '').replace(singleRe, '').trim();
    const normalized = normalizeWords(words, rawText);
    const normalizedWords = normalized.words;
    const wordEnds = (normalizedWords || []).map((word) => word.end).filter(Number.isFinite);
    const lineEnd = wordEnds.length ? Math.max(...wordEnds) : undefined;
    text = normalized.text;
    for (const time of stamps) {
      lines.push({
        time,
        end: Number.isFinite(lineEnd as number) && (lineEnd as number) > time ? lineEnd : undefined,
        text,
        words: normalizedWords,
        agent,
        background: background || undefined,
      });
    }
  }
  lines.sort((a, b) => a.time - b.time);
  // Extended LRCs may include translation/romanization on lines starting with `{tr}` / `{ro}`.
  return lines;
}

function plainToLines(raw: string): LyricsLine[] {
  return (raw || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((text) => text.trim())
    .filter((text) => text && !/^\[[a-z]+:.*\]$/i.test(text))
    .map((text) => ({ time: 0, text }));
}

/** Remove caption decoration and non-lyric sound tags without touching lyrics. */
function cleanLyricText(text: string): string {
  return String(text || '')
    .replace(/[\u266a\u266b\u266c]/g, '')
    .replace(/^>+\s*/g, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(
      /[\[(][^\])]*(?:music|applause|instrumental|silence|noise|laughter|cheering|singing|background|vocali[sz]ing|humming|whistling|chatter|murmur|indistinct|unintelligible|audio|संगीत|गाना गाने की आवाज़)[^\])]*[\])]/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Sound/music captions are not lyrics and must never be highlighted. */
function isNonLyricMarker(text: string): boolean {
  const value = text.trim();
  if (!value) return true;
  if (/^[\s♪♫♬\-–—.]+$/.test(value)) return true;
  if (
    /^[\[(]\s*[^\])]*(?:music|applause|silence|noise|inaudible|laughter|cheering|singing|instrumental|background|sfx|coughing|sighs?|groaning|vocali[sz]ing|humming|whistling|chatter|murmur|indistinct|unintelligible)[^\])]*[\])]\s*$/i.test(
      value,
    )
  ) {
    return true;
  }
  return /^(?:music|applause|silence|noise|inaudible|laughter|cheering|singing|instrumental)$/i.test(value);
}

/**
 * Songwriter/performer credit rows occasionally sit at the start of synced
 * LRC files with a timestamp of their own. Highlighting "Max Martin/..." as
 * the opening lyric during the intro looks completely out of sync.
 */
function isCreditLine(text: string, index: number): boolean {
  const value = text.trim();
  if (!value) return false;
  if (
    /^(?:lyrics?|lyricist|written|composed|composer|produced|producer|arranged|mixed|mastered|vocals?|music|songwriters?|label|copyright|作词|作曲|编曲|制作人|词|曲|演唱|原唱|监制|混音|母带)\s*(?:by\b|[:：\-])/i.test(
      value,
    )
  ) {
    return true;
  }
  // "Max Martin/Shellback/Taylor Swift" style credit rows at the very top.
  if (index < 4 && value.includes('/') && value.length <= 90 && !/[?!,.;:。，；：]/.test(value)) {
    const parts = value.split('/').map((part) => part.trim()).filter(Boolean);
    if (
      parts.length >= 2 &&
      parts.some((part) => part.includes(' ')) &&
      parts.every(
        (part) =>
          /^[\p{L}][\p{L}.'’\- ]*$/u.test(part) &&
          part.split(/\s+/).length <= 5 &&
          /^\p{Lu}/u.test(part),
      )
    ) {
      return true;
    }
  }
  return false;
}

function sanitizeProviderLines(lines: LyricsLine[]): LyricsLine[] {
  const output: LyricsLine[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const text = cleanLyricText(line.text);
    if (!text || isNonLyricMarker(text) || isCreditLine(text, index)) continue;
    output.push({ ...line, text });
  }
  return output;
}

/**
 * A provider can claim to be synced while only a handful of lines carry
 * timestamps (for example when a parser misses one timestamp format), or
 * while its timestamps belong to a different-length version of the song.
 * Treat those as static lyrics so the panel never highlights the wrong line.
 */
function isSynced(lines: LyricsLine[], duration = 0): boolean {
  const meaningful = lines.filter((line) => line.text.trim());
  if (meaningful.length < 2) return false;
  let positive = 0;
  let zero = 0;
  let invalid = 0;
  let maxTime = 0;
  for (const line of meaningful) {
    if (!Number.isFinite(line.time) || line.time < 0) invalid += 1;
    else if (line.time > 0) {
      positive += 1;
      if (line.time > maxTime) maxTime = line.time;
    } else zero += 1;
  }
  if (invalid > 1) return false;
  // Only the opening line may legitimately sit at 0s. Multiple zero-second
  // lines mean the provider returned untimestamped text mixed with timings.
  if (zero > 1) return false;
  if (positive < 1) return false;
  if (positive / meaningful.length < 0.8) return false;
  const distinct = new Set(meaningful.map((line) => Math.round(line.time * 100) / 100));
  if (distinct.size < 2) return false;
  if (duration > 30 && maxTime > duration + Math.max(12, duration * 0.08)) return false;

  // Some catalogue records contain a burst of consecutive lines packed into
  // a few milliseconds (for example placeholder durations of 13ms per word).
  // No real vocal can deliver several lines at 50-100 words per second; if
  // that happens more than once the timeline is corrupt and must stay static.
  const timed = meaningful
    .filter((line) => line.time > 0 && !line.background)
    .sort((a, b) => a.time - b.time);
  let impossible = 0;
  for (let index = 0; index < timed.length - 1; index += 1) {
    const line = timed[index];
    const gap = timed[index + 1].time - line.time;
    if (!(gap > 0) || gap > 1.5) continue;
    const wordCount = line.text.trim().split(/\s+/).filter(Boolean).length;
    const charCount = line.text.replace(/\s+/g, '').length;
    if ((wordCount >= 3 && gap < wordCount / 25) || (charCount >= 12 && gap < charCount / 80)) {
      impossible += 1;
    }
  }
  if (impossible >= 2) return false;
  return true;
}

/** Use the first real word boundary as the line start when the line tag is
 *  missing or later than the first syllable. */
function resolveLineStartTimes(lines: LyricsLine[]): LyricsLine[] {
  return lines.map((line) => {
    const starts = (line.words || [])
      .map((word) => word.start)
      .filter((start) => Number.isFinite(start) && start >= 0);
    if (!starts.length) return line;
    const firstWord = Math.min(...starts);
    if (!Number.isFinite(line.time) || line.time <= 0) {
      return firstWord > 0 ? { ...line, time: firstWord } : line;
    }
    if (firstWord > 0 && firstWord < line.time - 0.05) {
      return { ...line, time: firstWord };
    }
    return line;
  });
}

/** Remove provider timing metadata when a result cannot be trusted for sync. */
function toStaticLines(lines: LyricsLine[]): LyricsLine[] {
  return lines.map((line) => ({
    ...line,
    time: 0,
    end: undefined,
    words: undefined,
  }));
}

function hasRealWordTimings(line: LyricsLine): boolean {
  const words = line.words;
  if (!words?.length) return false;
  return words.every(
    (word) =>
      Number.isFinite(word.start) &&
      Number.isFinite(word.end) &&
      word.end > word.start,
  );
}

function wordTimedLineCount(lines: LyricsLine[]): number {
  return lines.reduce((count, line) => count + (hasRealWordTimings(line) ? 1 : 0), 0);
}

type ScriptName = 'latin' | 'arabic' | 'devanagari' | 'gurmukhi' | 'cjk' | 'cyrillic';

const SCRIPT_RANGES: Array<[ScriptName, RegExp]> = [
  ['latin', /[A-Za-z\u00c0-\u024f]/],
  ['arabic', /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/],
  ['devanagari', /[\u0900-\u097f]/],
  ['gurmukhi', /[\u0a00-\u0a7f]/],
  ['cjk', CJK_RE],
  ['cyrillic', /[\u0400-\u04ff]/],
];

function dominantScript(text: string): ScriptName | undefined {
  const counts = new Map<ScriptName, number>();
  for (const character of text) {
    for (const [name, pattern] of SCRIPT_RANGES) {
      if (pattern.test(character)) counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  let best: ScriptName | undefined;
  let max = 0;
  for (const [name, count] of counts) {
    if (count > max) {
      best = name;
      max = count;
    }
  }
  return max >= 4 ? best : undefined;
}

function tokenSet(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean),
  );
}

function lineSimilarity(a: string, b: string): number {
  const left = tokenSet(a);
  const right = tokenSet(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

/** Fraction of candidate lines that also appear in the reference, ignoring scripts. */
function textOverlap(candidate: LyricsLine[], reference: LyricsLine[]): number {
  const lines = candidate.map((line) => line.text.trim()).filter(Boolean);
  if (!lines.length || !reference.length) return 0;
  const otherLines = reference.map((line) => line.text.trim()).filter(Boolean);
  let matches = 0;
  for (const line of lines) {
    if (otherLines.some((other) => lineSimilarity(line, other) >= 0.6)) matches += 1;
  }
  return matches / lines.length;
}

/** Fraction of candidate line starts that land near a reference line start. */
function timingOverlap(candidate: LyricsLine[], reference: LyricsLine[], tolerance = 0.8): number {
  const times = candidate
    .filter((line) => line.time > 0 && !line.background)
    .map((line) => line.time)
    .sort((a, b) => a - b);
  const otherTimes = reference
    .filter((line) => line.time > 0 && !line.background)
    .map((line) => line.time)
    .sort((a, b) => a - b);
  if (times.length < 6 || otherTimes.length < 6) return 1;
  let matches = 0;
  for (const time of times) {
    if (otherTimes.some((other) => Math.abs(time - other) <= tolerance)) matches += 1;
  }
  return matches / times.length;
}

/**
 * A word-timed result is only useful when it is for the song that is playing.
 * Fuzzy providers occasionally return another track with the same title; a
 * low text AND timing overlap with the duration-matched reference means the
 * two results describe different songs.
 */
function lyricsTokenOverlap(a: LyricsLine[], b: LyricsLine[]): number {
  const collect = (lines: LyricsLine[]) => {
    const grams = new Set<string>();
    for (const line of lines) {
      const tokens = line.text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      if (tokens.length === 1) grams.add(tokens[0]);
      for (let index = 1; index < tokens.length; index += 1) {
        grams.add(`${tokens[index - 1]} ${tokens[index]}`);
      }
    }
    return grams;
  };
  const left = collect(a);
  const right = collect(b);
  if (!left.size || !right.size) return 1;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

function looksLikeDifferentSong(candidate: ProviderOutput, reference: ProviderOutput): boolean {
  const lines = candidate.lines.filter((line) => line.text.trim() && !line.background);
  const otherLines = reference.lines.filter((line) => line.text.trim() && !line.background);
  if (lines.length < 6 || otherLines.length < 6) return false;
  const script = dominantScript(lines.map((line) => line.text).join(' '));
  const otherScript = dominantScript(otherLines.map((line) => line.text).join(' '));
  if (!script || script !== otherScript) return false;
  if (textOverlap(lines, otherLines) >= 0.2 || lyricsTokenOverlap(lines, otherLines) >= 0.28) {
    return false;
  }
  // A plain reference has no timings to compare, so a completely different
  // lyric text is already enough to prove the candidate belongs to another
  // song. With a synced reference also require the timing to disagree.
  if (!reference.synced) return true;
  const timeScore = candidate.synced ? timingOverlap(lines, otherLines) : 1;
  return timeScore < 0.45;
}

function sameLyricsText(a: ProviderOutput, b: ProviderOutput): boolean {
  const left = a.lines.filter((line) => line.text.trim() && !line.background);
  const right = b.lines.filter((line) => line.text.trim() && !line.background);
  if (left.length < 4 || right.length < 4) return false;
  const script = dominantScript(left.map((line) => line.text).join(' '));
  const otherScript = dominantScript(right.map((line) => line.text).join(' '));
  if (script && otherScript && script !== otherScript) return false;
  return textOverlap(left, right) >= 0.35 || lyricsTokenOverlap(left, right) >= 0.5;
}

function sanitizeProviderOutput(output: ProviderOutput, duration: number): ProviderOutput {
  const lines = sanitizeProviderLines(output.lines);
  return {
    ...output,
    lines,
    synced: Boolean(output.synced) && isSynced(lines, duration),
  };
}

function alignmentTokens(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .normalize('NFC')
    .match(/[\p{L}\p{N}]+/gu) || [];
}

interface CaptionTimingToken {
  token: string;
  time: number;
}

/** Flatten exact-video captions into ordered word tokens with real times. */
function captionTimingTokens(lines: LyricsLine[]): CaptionTimingToken[] {
  const tokens: CaptionTimingToken[] = [];
  for (const line of lines) {
    const words = line.words?.filter(
      (word) => word && typeof word.text === 'string' && Number.isFinite(word.start),
    );
    if (words?.length) {
      for (const word of words) {
        const text = cleanLyricText(word.text);
        if (!text) continue;
        for (const token of alignmentTokens(text)) {
          tokens.push({ token, time: Math.max(0, word.start) });
        }
      }
    } else {
      const text = cleanLyricText(line.text);
      for (const token of alignmentTokens(text)) {
        tokens.push({ token, time: Math.max(0, line.time) });
      }
    }
  }
  return tokens;
}

function shiftLineBy(line: LyricsLine, offset: number): LyricsLine {
  const time = Math.max(0, line.time + offset);
  const rawEnd = Number.isFinite(line.end as number) ? (line.end as number) + offset : Number.NaN;
  const words = line.words?.map((word) => ({
    ...word,
    start: Math.max(0, word.start + offset),
    end: Math.max(0, word.end + offset),
  }));
  if (words) {
    for (const word of words) {
      if (!(word.end > word.start)) word.end = word.start + 0.05;
    }
  }
  return {
    ...line,
    time,
    end: Number.isFinite(rawEnd) && rawEnd > time ? rawEnd : undefined,
    words,
  };
}

interface ExactTimingMatch {
  lines: LyricsLine[];
  tokenCoverage: number;
  anchoredRatio: number;
  consistency: number;
  medianOffset: number;
}

/**
 * Line boundaries differ between YouTube auto-captions and catalogue LRC
 * files, so line-start overlap is not a reliable comparison. Instead align
 * the actual lyric token sequences (LCS) and measure how far every catalogue
 * line start sits from the exact caption word that sings it. A consistent
 * offset that covers most lines proves the result is for this performance;
 * an inconsistent offset (wrong edit/remix) is rejected.
 */
function alignLinesToExactTiming(
  candidateLines: LyricsLine[],
  exactLines: LyricsLine[],
): ExactTimingMatch | null {
  const cleanCandidate = sanitizeProviderLines(candidateLines);
  if (cleanCandidate.length < 4) return null;
  const captionTokens = captionTimingTokens(exactLines);
  if (captionTokens.length < 6) return null;

  const candidateScript = dominantScript(cleanCandidate.map((line) => line.text).join(' '));
  const exactScript = dominantScript(exactLines.map((line) => line.text).join(' '));
  if (candidateScript && exactScript && candidateScript !== exactScript) return null;

  const candidateTokens: Array<{ token: string; lineIndex: number; first: boolean }> = [];
  for (let lineIndex = 0; lineIndex < cleanCandidate.length; lineIndex += 1) {
    const tokens = alignmentTokens(cleanCandidate[lineIndex].text);
    for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
      candidateTokens.push({
        token: tokens[tokenIndex],
        lineIndex,
        first: tokenIndex === 0,
      });
    }
  }
  if (candidateTokens.length < 8) return null;

  const n = candidateTokens.length;
  const m = captionTokens.length;
  const rows: Uint16Array[] = [];
  for (let index = 0; index <= n; index += 1) rows.push(new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    const row = rows[i];
    const below = rows[i + 1];
    const token = candidateTokens[i].token;
    for (let j = m - 1; j >= 0; j -= 1) {
      if (token === captionTokens[j].token) {
        row[j] = below[j + 1] + 1;
      } else {
        const right = row[j + 1];
        const down = below[j];
        row[j] = down >= right ? down : right;
      }
    }
  }

  let i = 0;
  let j = 0;
  let matched = 0;
  const anchors = new Map<number, number>();
  while (i < n && j < m) {
    if (candidateTokens[i].token === captionTokens[j].token) {
      matched += 1;
      const item = candidateTokens[i];
      if (item.first && !anchors.has(item.lineIndex)) {
        anchors.set(item.lineIndex, captionTokens[j].time);
      }
      i += 1;
      j += 1;
    } else if (rows[i + 1][j] >= rows[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }

  const tokenCoverage = matched / Math.max(1, candidateTokens.length);
  const anchoredRatio = anchors.size / cleanCandidate.length;
  if (tokenCoverage < 0.3 || anchors.size < 3 || anchoredRatio < 0.55) return null;

  const offsets: number[] = [];
  for (const [lineIndex, captionTime] of anchors) {
    offsets.push(captionTime - cleanCandidate[lineIndex].time);
  }
  offsets.sort((a, b) => a - b);
  const middle = Math.floor(offsets.length / 2);
  const medianOffset =
    offsets.length % 2 === 0 ? (offsets[middle - 1] + offsets[middle]) / 2 : offsets[middle];
  const consistent = offsets.filter((offset) => Math.abs(offset - medianOffset) <= 1.0).length;
  const consistency = consistent / offsets.length;
  if (consistency < 0.7) return null;

  const lines = cleanCandidate
    .map((line, lineIndex) => {
      const anchored = anchors.get(lineIndex);
      const offset = anchored !== undefined ? anchored - line.time : medianOffset;
      return shiftLineBy(line, offset);
    })
    .sort((a, b) => a.time - b.time);
  return { lines, tokenCoverage, anchoredRatio, consistency, medianOffset };
}

function providerRank(configured: string[], provider: string): number {
  const index = configured.indexOf(provider);
  return index >= 0 ? index : 99;
}

function pickBestCatalog(candidates: ProviderOutput[], configured: string[]): ProviderOutput {
  return [...candidates].sort((a, b) => {
    const rank = providerRank(configured, a.provider) - providerRank(configured, b.provider);
    if (rank !== 0) return rank;
    const wordRatio = (output: ProviderOutput) =>
      wordTimedLineCount(output.lines) / Math.max(1, output.lines.length);
    const wordDiff = wordRatio(b) - wordRatio(a);
    if (Math.abs(wordDiff) > 0.01) return wordDiff;
    return b.lines.length - a.lines.length;
  })[0];
}

function consensusCatalogOutput(
  candidates: ProviderOutput[],
  configured: string[],
): ProviderOutput | null {
  const consensus = candidates.filter((candidate) =>
    candidates.some(
      (other) =>
        other !== candidate &&
        sameLyricsText(candidate, other) &&
        timingOverlap(candidate.lines, other.lines, 0.8) >= 0.6,
    ),
  );
  return consensus.length ? pickBestCatalog(consensus, configured) : null;
}

/**
 * Final provider resolution. Exact-video captions are the timing oracle:
 * catalogue lyrics are retimed line-by-line against them when the token
 * sequence matches, otherwise the already-exact captions are used. Without
 * exact captions, conflicting catalogue timelines are shown as static text
 * instead of arbitrarily highlighting one unverified version.
 */
function resolveOutput(
  chosen: ProviderOutput | null,
  settled: ProviderOutput[],
  duration: number,
  configured: string[],
): ProviderOutput | null {
  if (!chosen) return null;
  const cleanOutputs = settled.map((output) => sanitizeProviderOutput(output, duration));
  const cleanChosen =
    cleanOutputs.find((output) => output.provider === chosen.provider) ||
    sanitizeProviderOutput(chosen, duration);
  const exact = cleanOutputs.find(
    (output) =>
      output.provider === 'YouTubeSubtitle' &&
      output.synced &&
      output.lines.length >= 4,
  );
  const catalog = cleanOutputs.filter(
    (output) =>
      output.provider !== 'YouTube' &&
      output.provider !== 'YouTubeSubtitle' &&
      output.synced &&
      output.lines.length >= 4,
  );

  if (exact) {
    const aligned: ProviderOutput[] = [];
    for (const candidate of catalog) {
      const match = alignLinesToExactTiming(candidate.lines, exact.lines);
      if (!match) continue;
      if (!isSynced(match.lines, duration)) continue;
      aligned.push({ ...candidate, synced: true, lines: match.lines });
    }
    if (aligned.length) return pickBestCatalog(aligned, configured);
    const consensus = consensusCatalogOutput(catalog, configured);
    if (consensus) return consensus;
    return exact;
  }

  const lrc = cleanOutputs.find((output) => output.provider === 'LrcLib' && output.lines.length >= 4);
  if (
    FUZZY_MATCH_PROVIDERS.has(cleanChosen.provider as ProviderName) &&
    lrc &&
    looksLikeDifferentSong(cleanChosen, lrc)
  ) {
    return lrc;
  }
  const candidates = catalog.filter(
    (candidate) =>
      !lrc ||
      candidate === lrc ||
      !FUZZY_MATCH_PROVIDERS.has(candidate.provider as ProviderName) ||
      !looksLikeDifferentSong(candidate, lrc),
  );
  if (!candidates.length) return cleanChosen;

  let conflict = false;
  for (let left = 0; left < candidates.length && !conflict; left += 1) {
    for (let right = left + 1; right < candidates.length; right += 1) {
      const a = candidates[left];
      const b = candidates[right];
      if (!sameLyricsText(a, b)) continue;
      if (timingOverlap(a.lines, b.lines, 0.8) < 0.65) {
        conflict = true;
        break;
      }
    }
  }
  if (conflict) {
    const base = candidates.includes(cleanChosen)
      ? cleanChosen
      : pickBestCatalog(candidates, configured);
    return { ...base, synced: false, lines: toStaticLines(base.lines) };
  }
  return candidates.includes(cleanChosen) ? cleanChosen : pickBestCatalog(candidates, configured);
}

/** Sort, validate and remove duplicates before any result reaches the panel. */
function normalizeLines(lines: LyricsLine[]): LyricsLine[] {
  const seen = new Set<string>();
  const sanitized: LyricsLine[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line || typeof line.text !== 'string' || !Number.isFinite(line.time)) continue;
    const text = cleanLyricText(line.text);
    if (!text || isNonLyricMarker(text) || isCreditLine(text, index)) continue;
    sanitized.push({ ...line, text });
  }
  const sorted = resolveLineStartTimes(sanitized)
    .map((line) => {
      const clean: LyricsLine = { ...line, time: Math.max(0, line.time) };
      const words = clean.words
        ?.filter((word) => word && typeof word.text === 'string' && Number.isFinite(word.start))
        .map((word) => ({ ...word }))
        .sort((a, b) => a.start - b.start);
      if (words?.length) {
        for (let index = 0; index < words.length; index += 1) {
          const word = words[index];
          let end = Number.isFinite(word.end) && word.end > word.start ? word.end : word.start + 0.5;
          const nextStart = words[index + 1]?.start;
          if (Number.isFinite(nextStart) && nextStart > word.start && end > nextStart) end = nextStart;
          word.end = end;
        }
        clean.words = words;
      } else {
        clean.words = undefined;
      }
      return clean;
    })
    .sort((a, b) => a.time - b.time);

  const merged: LyricsLine[] = [];
  for (const line of sorted) {
    const key = `${line.time.toFixed(2)}:${line.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const previous = merged[merged.length - 1];
    // Bilingual LRC files put the translation on a second line with the exact
    // same timestamp. Keeping both made the previous line "end" instantly.
    const sameTime = previous && line.time > 0 && Math.abs(previous.time - line.time) < 0.02;
    if (sameTime) {
      const previousScore = Number(hasRealWordTimings(previous)) + (previous.background ? 0 : 1) + previous.text.length / 1000;
      const currentScore = Number(hasRealWordTimings(line)) + (line.background ? 0 : 1) + line.text.length / 1000;
      if (currentScore > previousScore) {
        line.translation = line.translation || previous.translation || (previous.text !== line.text ? previous.text : undefined);
        merged[merged.length - 1] = line;
      } else {
        previous.translation = previous.translation || (previous.text !== line.text ? line.text : undefined);
        previous.romanized = previous.romanized || line.romanized;
      }
      continue;
    }
    merged.push(line);
  }

  // Preserve provider line ends where available. When only word tags exist,
  // the last word is the line end; overlapping ends are clamped to the next
  // line so a highlight can never run into the following lyric.
  for (let index = 0; index < merged.length; index += 1) {
    const line = merged[index];
    if (line.words?.length) {
      const next = merged.slice(index + 1).find((candidate) => candidate.time > line.time + 0.02);
      const last = line.words[line.words.length - 1];
      if (next && next.time > last.start && (!(last.end > last.start) || last.end > next.time)) {
        last.end = next.time;
      }
      const wordEnd = Math.max(...line.words.map((word) => word.end));
      if (!Number.isFinite(line.end) || (line.end as number) <= line.time) {
        line.end = wordEnd;
      }
    }
    const nextLine = merged[index + 1];
    if (nextLine && Number.isFinite(line.end) && (line.end as number) > nextLine.time && nextLine.time > line.time) {
      line.end = nextLine.time;
    }
  }
  return merged;
}

type TtmlNode = Record<string, any>;

function ttmlText(nodes: TtmlNode[]): string {
  let text = '';
  for (const node of nodes) {
    if (typeof node['#text'] === 'string') text += node['#text'];
    for (const key of Object.keys(node)) {
      if (key === ':@' || key === '#text') continue;
      if (Array.isArray(node[key])) text += ttmlText(node[key]);
    }
  }
  return text;
}

/**
 * BetterLyrics/Apple TTML uses nested spans for background vocals and only
 * puts begin/end on the actual syllable spans. A flat regex parser treated a
 * whole background wrapper as one invalid word and discarded every timing on
 * the line. Walk the XML tree instead and keep real syllable boundaries.
 */
export function parseTtml(raw: string): LyricsLine[] {
  if (!raw) return [];
  let tree: TtmlNode[];
  try {
    tree = new XMLParser({
      ignoreAttributes: false,
      preserveOrder: true,
      trimValues: false,
      parseTagValue: false,
      commentPropName: '#comment',
    }).parse(raw) as TtmlNode[];
  } catch {
    return plainToLines(raw.replace(/<[^>]+>/g, ''));
  }

  // TTML can contain paragraphs without begin/end and without timed spans.
  // They carry text but no position in the song. Keeping them at 0 makes the
  // first line appear before the intro and steals the highlight from the real
  // opening line. Keep them only as a plain-text fallback when the document has
  // no timed lines at all.
  const timedLines: LyricsLine[] = [];
  const untimedLines: LyricsLine[] = [];
  const visit = (nodes: TtmlNode[]) => {
    for (const node of nodes) {
      if (Array.isArray(node.p)) {
        const attrs = (node[':@'] || {}) as Record<string, string>;
        const lineBegin = attrs['@_begin'] ? timeToSeconds(attrs['@_begin']) : Number.NaN;
        const lineEnd = attrs['@_end'] ? timeToSeconds(attrs['@_end']) : Number.NaN;
        const lineBackground = attrs['@_ttm:role'] === 'x-bg';
        const words: LyricWord[] = [];
        const textParts: string[] = [];
        const collect = (children: TtmlNode[], background: boolean) => {
          for (const child of children) {
            if (typeof child['#text'] === 'string') {
              textParts.push(child['#text']);
              continue;
            }
            if (!Array.isArray(child.span)) continue;
            const spanAttrs = (child[':@'] || {}) as Record<string, string>;
            const isBackground = background || spanAttrs['@_ttm:role'] === 'x-bg';
            const begin = spanAttrs['@_begin'] ? timeToSeconds(spanAttrs['@_begin']) : Number.NaN;
            const end = spanAttrs['@_end'] ? timeToSeconds(spanAttrs['@_end']) : Number.NaN;
            const spanText = ttmlText(child.span);
            if (Number.isFinite(begin)) {
              textParts.push(spanText);
              const text = spanText.replace(/\s+/g, ' ').trim();
              if (text && !isBackground) {
                words.push({ text, start: Math.max(0, begin), end: Math.max(0, end) });
              }
            } else {
              collect(child.span, isBackground);
            }
          }
        };
        collect(node.p as TtmlNode[], lineBackground);
        const plain = textParts.join('').replace(/\s+/g, ' ').trim();
        if (!plain) continue;
        // Some providers emit only `begin` per syllable. The next syllable's
        // begin (or the paragraph end) is a real boundary, not a guess.
        for (let index = 0; index < words.length; index += 1) {
          const word = words[index];
          if (Number.isFinite(word.end) && word.end > word.start) continue;
          const nextStart = words[index + 1]?.start;
          const boundary = Number.isFinite(nextStart) ? nextStart : lineEnd;
          if (Number.isFinite(boundary) && boundary > word.start) word.end = boundary;
        }
        const validWords = words.filter(
          (word) => Number.isFinite(word.start) && Number.isFinite(word.end) && word.end > word.start,
        );
        const normalized = validWords.length
          ? normalizeWords(validWords, plain)
          : { words: undefined, text: plain };
        const resolvedTime = Number.isFinite(lineBegin)
          ? lineBegin
          : (validWords[0]?.start ?? Number.NaN);
        const wordEnds = validWords.map((word) => word.end).filter(Number.isFinite);
        const resolvedEnd = Number.isFinite(lineEnd)
          ? lineEnd
          : (wordEnds.length ? Math.max(...wordEnds) : Number.NaN);
        const line: LyricsLine = {
          time: Number.isFinite(resolvedTime) ? Math.max(0, resolvedTime) : 0,
          end:
            Number.isFinite(resolvedTime) &&
            Number.isFinite(resolvedEnd) &&
            (resolvedEnd as number) > (resolvedTime as number)
              ? Math.max(0, resolvedEnd)
              : undefined,
          text: normalized.text,
          words: normalized.words,
          background: lineBackground || undefined,
        };
        if (Number.isFinite(resolvedTime)) timedLines.push(line);
        else untimedLines.push(line);
        continue;
      }
      for (const key of Object.keys(node)) {
        if (key === ':@' || key === '#text') continue;
        if (Array.isArray(node[key])) visit(node[key]);
      }
    }
  };
  visit(tree);
  if (!timedLines.length) {
    if (untimedLines.length) return untimedLines;
    return plainToLines(raw.replace(/<[^>]+>/g, ''));
  }
  timedLines.sort((a, b) => a.time - b.time);
  return timedLines;
}

function timeToSeconds(value: string): number {
  const trimmed = value.trim();
  if (/^-?\d+(\.\d+)?ms$/i.test(trimmed)) return Number.parseFloat(trimmed) / 1000;
  if (/^-?\d+(\.\d+)?s$/i.test(trimmed)) return Number.parseFloat(trimmed);
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const parts = trimmed.split(':').map(Number);
  if (parts.some(Number.isNaN)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return Number(trimmed) || 0;
}

async function fromYouTube(track: Track): Promise<ProviderOutput | null> {
  try {
    const next = parseNext(await innertube.next({ videoId: track.id }));
    if (!next.lyricsEndpoint) return null;
    const raw = parseLyrics(await innertube.lyrics(next.lyricsEndpoint));
    if (!raw) return null;
    return { provider: 'YouTube', raw, synced: false, lines: plainToLines(raw) };
  } catch {
    return null;
  }
}

async function fromBetterLyrics(track: Track): Promise<ProviderOutput | null> {
  // The API moved from lyrics-api.boidu.dev to api.betterlyrics.org. Its
  // cache key includes all four fields, so a request without album/duration
  // is a guaranteed cache miss (and therefore a 401 without an API key).
  const base = 'https://api.betterlyrics.org/getLyrics';
  const exact = new URLSearchParams({
    s: cleanTitle(track.title),
    a: primaryArtist(track),
    al: track.album?.name || '',
    d: String(Math.round(track.duration || 0)),
  });
  const blank = new URLSearchParams({
    s: cleanTitle(track.title),
    a: primaryArtist(track),
    al: '',
    d: '0',
  });
  const urls = [`${base}?${exact.toString()}`];
  if (blank.toString() !== exact.toString()) urls.push(`${base}?${blank.toString()}`);
  for (const url of urls) {
    const json = await fetchJson<any>(url);
    const ttml = (json?.ttml || '').trim();
    if (!ttml) continue;
    const parsed = parseTtml(ttml);
    if (!parsed.length) continue;
    // The selected catalogue entry can be another edit/remix with the same
    // title. Its timing must match the actual audio length or it is only
    // useful as static text.
    const wrongLength = durationMismatch(track.duration, ttmlDuration(ttml));
    const lines = wrongLength ? toStaticLines(parsed) : parsed;
    return {
      provider: 'BetterLyrics',
      raw: ttml,
      synced: !wrongLength && isSynced(lines, track.duration),
      lines,
    };
  }
  return null;
}

async function fromLyricsPlus(track: Track): Promise<ProviderOutput | null> {
  const bases = [
    'https://lyricsplus.binimum.org',
    'https://lyricsplus.atomix.one',
    'https://lyricsplus.prjktla.my.id',
    'https://lyricsplus-seven.vercel.app',
  ];
  for (const base of bases) {
    const url = `${base}/v2/lyrics/get?title=${encode(cleanTitle(track.title))}&artist=${encode(primaryArtist(track))}` +
      (track.duration ? `&duration=${track.duration}` : '') +
      (track.album?.name ? `&album=${encode(track.album.name)}` : '');
    const json = await fetchJson<any>(url, 12000);
    const items = json?.lyrics;
    if (!Array.isArray(items) || !items.length) continue;
    const selected = json?.processingTime?.selectedSongMetadata;
    const meta = json?.metadata || {};
    if (
      !metadataCompatible(track, {
        title: selected?.title || meta.title,
        artist: selected?.artist || meta.artist,
      })
    ) {
      continue;
    }
    const providerDuration =
      looseDuration(selected?.duration) || looseDuration(meta.totalDuration);
    const wrongLength = durationMismatch(track.duration, providerDuration);
    const parsed: LyricsLine[] = items.map((item: any) => {
      const words = Array.isArray(item.syllabus)
        ? item.syllabus
            .filter((w: any) => String(w.text || '').length)
            .map((w: any) => ({
              text: String(w.text),
              start: Number(w.time || 0) / 1000,
              end: (Number(w.time || 0) + Number(w.duration || 0)) / 1000,
              space: /\s$/.test(String(w.text)) ? true : undefined,
            }))
        : undefined;
      const { words: normalized, text } = normalizeWords(words ?? [], String(item.text || ''));
      return {
        time: Number(item.time || 0) / 1000,
        text: text || String(item.text || '').trim(),
        words: normalized,
        translation: item.translation?.text || undefined,
        romanized: item.transliteration?.text || undefined,
        agent: normalizeAgent(item.element?.singer),
        background: Boolean(item.syllabus?.some((w: any) => w.isBackground)),
      };
    }).filter((line: LyricsLine) => line.text);
    if (!parsed.length) continue;
    const lines = wrongLength ? toStaticLines(parsed) : parsed;
    return {
      provider: 'LyricsPlus',
      raw: JSON.stringify(json).slice(0, 200_000),
      synced: !wrongLength && isSynced(lines, track.duration),
      lines,
    };
  }
  return null;
}

async function fromLrcLib(track: Track): Promise<ProviderOutput | null> {
  const params = new URLSearchParams({
    track_name: cleanTitle(track.title),
    artist_name: primaryArtist(track),
  });
  if (track.album?.name) params.set('album_name', track.album.name);
  if (track.duration) params.set('duration', String(Math.round(track.duration)));
  let json = await fetchJson<any>(`https://lrclib.net/api/get?${params.toString()}`);
  let lengthMismatch = false;
  if (!json) {
    const search = await fetchJson<any[]>(
      `https://lrclib.net/api/search?track_name=${encode(cleanTitle(track.title))}&artist_name=${encode(primaryArtist(track))}`,
    );
    if (Array.isArray(search) && search.length) {
      const candidate = search
        .filter(
          (entry) =>
            (entry.syncedLyrics || entry.plainLyrics) &&
            metadataCompatible(track, { title: entry.trackName, artist: entry.artistName }),
        )
        .sort((a, b) => Math.abs((a.duration || 0) - track.duration) - Math.abs((b.duration || 0) - track.duration))[0];
      json = candidate;
      lengthMismatch = durationMismatchFlag(track.duration, candidate?.duration);
    }
  }
  if (!json || json.instrumental) return null;
  if (
    json.trackName &&
    !metadataCompatible(track, { title: json.trackName, artist: json.artistName })
  ) {
    return null;
  }
  lengthMismatch = lengthMismatch || durationMismatchFlag(track.duration, json.duration);
  let raw = json.syncedLyrics || json.plainLyrics;
  if (!raw) return null;
  let lines = json.syncedLyrics ? parseLrc(json.syncedLyrics) : [];
  let synced = isSynced(lines, track.duration);
  if (synced && lengthMismatch) {
    synced = false;
    lines = lines.map((line) => ({ time: 0, text: line.text }));
    raw = json.plainLyrics || raw;
  }
  if (!synced && json.plainLyrics) {
    const plainLines = plainToLines(json.plainLyrics);
    if (plainLines.length) {
      lines = plainLines;
      raw = json.plainLyrics;
    }
  }
  if (!lines.length) return null;
  return { provider: 'LrcLib', raw, synced, lines };
}

async function fromKuGou(track: Track): Promise<ProviderOutput | null> {
  const query = `${cleanTitle(track.title)} - ${primaryArtist(track)}`;
  const results = await fetchJson<any>(
    `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encode(query)}&duration=${Math.round((track.duration || 0) * 1000)}`,
  );
  const candidates = (Array.isArray(results?.candidates) ? results.candidates : []).filter(
    (entry: any) =>
      entry?.id &&
      entry?.accesskey &&
      metadataCompatible(track, { title: entry.songName, artist: entry.singerName }),
  );
  if (!candidates.length) return null;
  // Prefer a candidate whose own duration matches this audio before the
  // provider's search-score ordering.
  const candidateSeconds = (entry: any): number | undefined => {
    const value = Number(entry?.duration);
    return Number.isFinite(value) && value > 0 ? value / 1000 : undefined;
  };
  const candidate =
    candidates.find((entry: any) => !durationMismatch(track.duration, candidateSeconds(entry))) ||
    candidates[0];
  if (!candidate?.id || !candidate?.accesskey) return null;
  const json = await fetchJson<any>(
    `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encode(String(candidate.id))}&accesskey=${encode(String(candidate.accesskey))}&fmt=lrc&charset=utf8`,
  );
  if (!json?.content) return null;
  const raw = Buffer.from(json.content, 'base64').toString('utf8');
  let text = raw;
  if (/^lrc\d*\s*$/i.test(raw.slice(0, 20).trim()) && raw.includes('\n')) {
    const nl = raw.indexOf('\n');
    text = raw.slice(nl + 1);
  }
  const parsed = parseLrc(text);
  if (!parsed.length) return null;
  const wrongLength = durationMismatch(track.duration, candidateSeconds(candidate));
  const lines = wrongLength ? toStaticLines(parsed) : parsed;
  return {
    provider: 'KuGou',
    raw: text,
    synced: !wrongLength && isSynced(lines, track.duration),
    lines,
  };
}

async function fromZemer(track: Track): Promise<ProviderOutput | null> {
  const json = await fetchJson<any>(`https://search.zemer.io/lyrics/resolve?videoId=${encode(track.id)}`);
  if (!json?.sources?.length) return null;
  const ranked = [...json.sources].sort((a: any, b: any) => {
    const rank = (s: any) => (s.type === 'jkaraoke' ? 0 : s.type === 'lrclib' ? 1 : s.type === 'bookmark' ? 2 : 3);
    return Number(Boolean(a.synced) ? 0 : 1) - Number(Boolean(b.synced) ? 0 : 1) || rank(a) - rank(b);
  });
  for (const source of ranked) {
    if (
      !metadataCompatible(track, {
        title: source.title || source.songName || json.title,
        artist: source.artist || source.singerName || json.artist,
      })
    ) {
      continue;
    }
    let raw: string | null = source.syncedLrc || source.plain || null;
    let sourceDuration = looseDuration(source.duration) ?? looseDuration(json.duration);
    if (!raw && source.type === 'lrclib' && source.trackId) {
      const entry = await fetchJson<any>(`https://lrclib.net/api/get/${source.trackId}`);
      if (
        entry &&
        !metadataCompatible(track, { title: entry.trackName, artist: entry.artistName })
      ) {
        continue;
      }
      raw = entry?.syncedLyrics || entry?.plainLyrics || null;
      sourceDuration = sourceDuration ?? looseDuration(entry?.duration);
    }
    if (!raw) continue;
    const parsed = /\[\d{1,3}:\d{2}/.test(raw) ? parseLrc(raw) : plainToLines(raw);
    if (!parsed.length) continue;
    const wrongLength = durationMismatch(track.duration, sourceDuration);
    const lines = wrongLength ? toStaticLines(parsed) : parsed;
    return {
      provider: 'Zemer',
      raw,
      synced: !wrongLength && isSynced(lines, track.duration),
      lines,
    };
  }
  return null;
}

const CAPTION_ARTISTS: Record<string, string[]> = {
  pa: ['diljit', 'ap dhillon', 'sidhu moose', 'karan aujla', 'shubh', 'guru randhawa', 'b praak', 'ammy virk', 'jass manak', 'harrdy sandhu', 'mansher', 'khan bhaini'],
  hi: ['arijit', 'atif aslam', 'sonu nigam', 'shreya ghoshal', 'neha kakkar', 'jubin nautiyal', 'darshan raval', 'badshah', 'pritam', 'amit trivedi', 'tanishk', 'vishal mishra', 'udit narayan', 'alka yagnik', 'kishore kumar', 'mohammed rafi', 'lata mangeshkar', 'asha bhosle', 'armaan malik', 'rahat fateh'],
  ta: ['anirudh', 'a.r. rahman', 'ar rahman', 'sid sriram', 'ilaiyaraaja', 'yuvan shankar', 'g.v. prakash', 'harris jayaraj', 'saindhavi'],
  te: ['devi sri prasad', 'dsp', 'thaman', 's. thaman', 'manisharma', 'keeravani', 'sid sriram'],
  bn: ['arijit', 'anupam roy', 'jeet ganguli', 'shreya ghoshal'],
  ko: ['bts', 'blackpink', 'stray kids', 'twice', 'newjeans', 'aespa', 'exo', 'iu', 'seventeen', 'txt', 'enhypen', 'ive', 'le sserafim'],
  ja: ['yoasobi', 'kenshi yonezu', 'ado', 'aimer', 'fujii kaze', 'li sa', 'official hige dandism', 'king gnu', 'eve', 'milet'],
  es: ['bad bunny', 'j balvin', 'maluma', 'karol g', 'shakira', 'rauw alejandro', 'feid', 'piso 21', 'ozuna', 'daddy yankee', 'anuel', 'becky g', 'quevedo'],
  pt: ['anitta', 'luan santana', 'jorge & mateus', 'henrique & juliano', 'mc ', 'gusttavo lima', 'marília mendonça'],
  fr: ['stromae', 'aya nakamura', 'indila', 'soprano', 'dadju', 'gims'],
  de: ['rammstein', 'mark forster', 'helene fischer', 'apache 207'],
  ar: ['amr diab', 'tamer hosny', 'nancy ajram', 'fairuz', 'kadim al sahir', 'saad ramzy'],
  ru: ['morgenshtern', 'basta', 'miyagi', 'egor kreed', 'artik & asti'],
};

function detectCaptionLanguage(track: Track): string {
  const haystack = [track.title || '', track.album?.name || '', ...(track.artists || []).map((artist) => artist.name || '')].join(' ');
  if (/[\u0a00-\u0a7f]/.test(haystack)) return 'pa';
  if (/[\u0900-\u097f]/.test(haystack)) return 'hi';
  if (/[\u0980-\u09ff]/.test(haystack)) return 'bn';
  if (/[\u0b80-\u0bff]/.test(haystack)) return 'ta';
  if (/[\u0c00-\u0c7f]/.test(haystack)) return 'te';
  if (/[\u0c80-\u0cff]/.test(haystack)) return 'kn';
  if (/[\u0d00-\u0d7f]/.test(haystack)) return 'ml';
  if (/[\u3040-\u30ff]/.test(haystack)) return 'ja';
  if (/[\uac00-\ud7af]/.test(haystack)) return 'ko';
  if (/[\u4e00-\u9fff]/.test(haystack)) return 'zh';
  if (/[\u0400-\u04ff]/.test(haystack)) return 'ru';
  if (/[\u0600-\u06ff]/.test(haystack)) return 'ar';
  if (/[\u0e00-\u0e7f]/.test(haystack)) return 'th';
  if (/[\u0370-\u03ff]/.test(haystack)) return 'el';
  const lower = haystack.toLowerCase();
  for (const [code, artists] of Object.entries(CAPTION_ARTISTS)) {
    if (artists.some((artist) => lower.includes(artist))) return code;
  }
  return '';
}

function captionLanguagesFor(track: Track): string[] {
  const ordered: string[] = [];
  const add = (value: string) => {
    const code = String(value || '').trim().toLowerCase().split(/[-_]/)[0];
    if (code && !ordered.includes(code)) ordered.push(code);
  };
  add(detectCaptionLanguage(track));
  const prefs = settingsStore.get().personalization?.preferredLanguages || [];
  for (const language of prefs) add(language);
  add('en');
  add('hi');
  return ordered;
}

async function fromYouTubeSubtitle(track: Track): Promise<ProviderOutput | null> {
  // JSON3 keeps per-word `tOffsetMs`; the VTT fallback is line-level only.
  const languages = captionLanguagesFor(track);
  const wordLines = sanitizeProviderLines(await streams.fetchWordCaptions(track.id, 15_000, languages));
  if (wordLines.length) {
    return {
      provider: 'YouTubeSubtitle',
      raw: JSON.stringify(wordLines).slice(0, 200_000),
      synced: isSynced(wordLines, track.duration),
      lines: wordLines,
    };
  }
  const raw = await streams.fetchSubtitles(track.id, 10_000, languages);
  if (!raw) return null;
  const lines = sanitizeProviderLines(parseLrc(raw));
  if (!lines.length) return null;
  return { provider: 'YouTubeSubtitle', raw, synced: isSynced(lines, track.duration), lines };
}

const PROVIDERS: Record<string, (track: Track) => Promise<ProviderOutput | null>> = {
  YouTube: fromYouTube,
  BetterLyrics: fromBetterLyrics,
  LyricsPlus: fromLyricsPlus,
  LrcLib: fromLrcLib,
  KuGou: fromKuGou,
  Zemer: fromZemer,
  YouTubeSubtitle: fromYouTubeSubtitle,
  // Paxsenix needs an Apple Music token; it is attempted after the other
  // providers so a tokenless failure never blocks an available result.
  Paxsenix: async () => null,
};

export class LyricsService {
  private cache = new Map<string, { at: number; result: LyricsResult | null }>();
  private pending = new Map<string, Promise<LyricsResult | null>>();

  async fetch(track: Track, providers?: string[], force = false): Promise<LyricsResult | null> {
    const configured = providers?.length
      ? providers
      : settingsStore.get().lyricsProviders;
    const key = `${track.id}:${cleanTitle(track.title).toLowerCase()}:${primaryArtist(track).toLowerCase()}:${configured.join(',')}`;
    const cached = this.cache.get(key);
    if (!force && cached) {
      const ttl = !cached.result
        ? 2 * 60_000
        : cached.result.synced
          ? 30 * 60_000
          : 5 * 60_000;
      if (Date.now() - cached.at < ttl) return cached.result;
    }
    // Background prefetch and an immediately opened lyrics panel share one
    // request instead of hitting every provider twice.
    const running = this.pending.get(key);
    if (running) return running;
    const task = this.fetchUncached(track, configured, key);
    this.pending.set(key, task);
    try {
      return await task;
    } finally {
      this.pending.delete(key);
    }
  }

  private async fetchUncached(
    track: Track,
    configured: string[],
    key: string,
  ): Promise<LyricsResult | null> {
    const tasks = configured
      .map((name, rank) => {
        const provider = PROVIDERS[name];
        return provider ? { name, rank, task: provider(track).catch(() => null) } : undefined;
      })
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

    if (!tasks.length) return null;

    const settledOutputs: ProviderOutput[] = [];
    const output = await new Promise<ProviderOutput | null>((resolve) => {
      let settled = 0;
      const settledNames = new Set<string>();
      let finished = false;
      let best: { output: ProviderOutput; rank: number } | null = null;
      let graceTimer: ReturnType<typeof setTimeout> | undefined;

      const finish = () => {
        if (finished) return;
        finished = true;
        if (graceTimer) clearTimeout(graceTimer);
        clearTimeout(overallTimer);
        resolve(best?.output ?? null);
      };

      type Score = [number, number, number, number, number, number, number];
      const score = (item: { output: ProviderOutput; rank: number }): Score => {
        const total = item.output.lines.length || 1;
        const wordCount = wordTimedLineCount(item.output.lines);
        const wordRatio = wordCount / total;
        const realLines = item.output.lines.filter(
          (line) =>
            line.text.trim() &&
            !/^\s*\[(?:music|applause|silence|noise|inaudible|laughter|singing)\b/i.test(line.text),
        ).length;
        const credible = total >= 4 && realLines / total >= 0.6;
        // Auto-captions contain speech and non-lyric markers. They used to win
        // purely because they had word timings, then "match" the wrong vocals.
        const captionLike =
          item.output.provider === 'YouTubeSubtitle' && (!credible || realLines < 4);
        const exact = EXACT_TRACK_PROVIDERS.has(item.output.provider as ProviderName);
        return [
          item.output.synced ? 1 : 0,
          credible ? 1 : 0,
          captionLike ? 0 : 1,
          // Exact-video lyrics are timing-accurate for this audio. Rank them
          // above a fuzzy catalogue match before provider order/word timing
          // decide, so "correct line at the correct second" always wins.
          exact ? 1 : 0,
          -item.rank,
          wordRatio >= 0.5 && credible ? 2 : wordCount > 0 ? 1 : 0,
          wordRatio,
        ];
      };
      const isBetter = (candidate: { output: ProviderOutput; rank: number }, current: { output: ProviderOutput; rank: number }) => {
        const a = score(candidate);
        const b = score(current);
        for (let index = 0; index < a.length; index += 1) {
          if (a[index] !== b[index]) return a[index] > b[index];
        }
        return false;
      };

      const consider = (output: ProviderOutput | null, rank: number) => {
        if (!output?.lines.length) return;
        const candidate = { output, rank };
        if (!best || isBetter(candidate, best)) best = candidate;
        // Word-level providers routinely arrive after line-level ones. Keep the
        // current synced result visible, but wait longer while a word-capable
        // provider is still in flight so karaoke is not silently downgraded.
        if (graceTimer) clearTimeout(graceTimer);
        const bestScore = score(best);
        const wordProviderPending = tasks.some(
          (task) => WORD_CAPABLE_PROVIDERS.has(task.name as ProviderName) && !settledNames.has(task.name),
        );
        let grace =
          bestScore[5] === 2 ? 900 : wordProviderPending && bestScore[5] < 2 ? 3_000 : bestScore[0] ? 300 : 1_200;
        // Give the duration-matched reference a moment to land before a fuzzy
        // word-level provider becomes final; that is what catches wrong-song
        // matches such as "Tum Ho" resolving to "Tum Se Hi".
        const validationPending = tasks.some(
          (task) =>
            VALIDATION_PROVIDERS.has(task.name as ProviderName) && !settledNames.has(task.name),
        );
        if (FUZZY_MATCH_PROVIDERS.has(best.output.provider as ProviderName) && validationPending) {
          grace = Math.max(grace, 1_600);
        }
        // The exact-video provider carries the only timestamps guaranteed to
        // match this audio. Do not finalise a fuzzy match before it lands.
        const exactPending = tasks.some(
          (task) =>
            EXACT_TRACK_PROVIDERS.has(task.name as ProviderName) && !settledNames.has(task.name),
        );
        if (exactPending && !EXACT_TRACK_PROVIDERS.has(best.output.provider as ProviderName)) {
          grace = Math.max(grace, 6_000);
        }
        graceTimer = setTimeout(finish, grace);
      };

      const overallTimer = setTimeout(finish, 18_000);
      for (const entry of tasks) {
        entry.task.then((result) => {
          settled += 1;
          settledNames.add(entry.name);
          if (result) settledOutputs.push(result);
          consider(result, entry.rank);
          if (settled === tasks.length) finish();
        });
      }
    });

    const chosen = resolveOutput(output, settledOutputs, track.duration || 0, configured);
    if (!chosen) {
      this.cache.set(key, { at: Date.now(), result: null });
      return null;
    }

    const normalized = normalizeLines(chosen.lines);
    const synced = chosen.synced && isSynced(normalized, track.duration);
    const lines = synced ? normalized : toStaticLines(normalized);
    const wordCount = synced ? wordTimedLineCount(lines) : 0;
    const result: LyricsResult = {
      provider: chosen.provider,
      synced,
      lines,
      raw: chosen.raw,
      wordTimedLineCount: wordCount,
      wordTimed: wordCount > 0 && wordCount / (lines.length || 1) >= 0.5,
    };
    this.cache.set(key, { at: Date.now(), result });
    return result;
  }

  async translate(lines: string[], targetLanguage?: string): Promise<TranslationResult> {
    const settings = settingsStore.get().translation;
    const language = targetLanguage || settings.targetLanguage;
    if (!lines.some((line) => line.trim())) return { lines: lines.map(() => ''), provider: settings.provider };
    const hasDeepL = Boolean(settings.deeplApiKey.trim());
    const hasOpenAI = Boolean(settings.openaiApiKey.trim());
    if (settings.provider === 'deepl' && hasDeepL) {
      const translated = await this.translateDeepL(lines, language, settings.deeplApiKey.trim());
      return { lines: translated, provider: 'deepl' };
    }
    if (settings.provider === 'openai' && hasOpenAI) {
      const translated = await this.translateOpenAI(lines, language, settings);
      return { lines: translated, provider: 'openai' };
    }
    // Built-in provider (no API key). Also the graceful fallback for older
    // profiles that still point at DeepL/OpenAI without a saved key.
    if (settings.provider === 'google' || !hasDeepL) {
      const translated = await this.translateGoogle(lines, language);
      return { lines: translated, provider: 'Google Translate' };
    }
    throw new Error(
      `Add ${settings.provider === 'deepl' ? 'a DeepL API key' : 'an OpenAI-compatible API key'} in Settings → Lyrics to translate.`,
    );
  }

  private async translateGoogle(lines: string[], language: string): Promise<string[]> {
    const target = googleLanguage(language);
    const output: string[] = [];
    let start = 0;
    while (start < lines.length) {
      let end = start;
      let chars = 0;
      while (end < lines.length) {
        const lineLength = lines[end].length + 1;
        if (end > start && (chars + lineLength > 2200 || end - start >= 40)) break;
        chars += lineLength;
        end += 1;
      }
      const batch = lines.slice(start, end);
      output.push(...(await this.translateGoogleBatch(batch, target)));
      start = end;
    }
    return output;
  }

  private async translateGoogleBatch(batch: string[], target: string): Promise<string[]> {
    const endpoint = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t`;
    const requestLine = async (text: string): Promise<string> => {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        },
        body: `q=${encodeURIComponent(text)}`,
        signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) throw new Error(`Translation service returned HTTP ${response.status}.`);
      const json: any = await response.json();
      const segments = Array.isArray(json?.[0]) ? json[0] : [];
      const translated = segments.map((segment: any) => String(segment?.[0] || '')).join('');
      if (!translated && text.trim()) throw new Error('The translator returned no text.');
      return translated;
    };

    const batchText = batch.join('\n');
    if (batchText.trim()) {
      const translated = await requestLine(batchText);
      const split = translated.split('\n');
      if (split.length === batch.length) {
        return split.map((line, index) => (batch[index].trim() ? line : ''));
      }
    }
    // A sentence can still be merged/split differently on rare inputs. Fall
    // back to one line per request so index alignment stays exact.
    const aligned: string[] = [];
    for (const line of batch) {
      if (!line.trim()) {
        aligned.push('');
        continue;
      }
      aligned.push(await requestLine(line));
    }
    return aligned;
  }

  private async translateDeepL(lines: string[], language: string, apiKey: string): Promise<string[]> {
    const endpoint = apiKey.endsWith(':fx')
      ? 'https://api-free.deepl.com/v2/translate'
      : 'https://api.deepl.com/v2/translate';
    const target = deeplLanguage(language);
    const output: string[] = [];
    // DeepL accepts at most 50 text entries per request. Keep batches small so
    // normal songs do not fail with HTTP 400.
    for (let offset = 0; offset < lines.length; offset += 40) {
      const batch = lines.slice(offset, offset + 40);
      const requestBatch = batch.map((line) => (line.trim() ? line : ' '));
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `DeepL-Auth-Key ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: requestBatch,
          target_lang: target,
          preserve_formatting: true,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).trim().slice(0, 200);
        throw new Error(`DeepL returned HTTP ${response.status}${detail ? `: ${detail}` : '.'}`);
      }
      const json: any = await response.json();
      const translations = Array.isArray(json?.translations) ? json.translations : [];
      if (translations.length !== batch.length) {
        throw new Error(`DeepL returned ${translations.length} translations for ${batch.length} lyric lines.`);
      }
      output.push(...translations.map((entry: any, index: number) => (batch[index].trim() ? String(entry?.text || '') : '')));
    }
    return output;
  }

  private async translateOpenAI(
    lines: string[],
    language: string,
    settings: TranslationSettings,
  ): Promise<string[]> {
    const output: string[] = [];
    // Align by index, not by newline count. Providers often merge or omit
    // blank lines, which previously shifted every following translation.
    for (let offset = 0; offset < lines.length; offset += 25) {
      const batch = lines.slice(offset, offset + 25);
      const response = await fetch(`${settings.openaiBaseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.openaiApiKey.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: settings.openaiModel || 'gpt-4o-mini',
          temperature: 0,
          messages: [
            {
              role: 'system',
              content:
                `Translate every line to ${language}. Keep the same number of lines and the same order. ` +
                'Keep empty lines empty. Do not merge lines, add numbering, or add commentary. ' +
                'Return JSON only in the form {"lines":["translated line", ...]}.',
            },
            { role: 'user', content: JSON.stringify({ lines: batch }) },
          ],
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).trim().slice(0, 200);
        throw new Error(`OpenAI returned HTTP ${response.status}${detail ? `: ${detail}` : '.'}`);
      }
      const json: any = await response.json();
      const choice = json?.choices?.[0];
      if (choice?.finish_reason === 'length') throw new Error('The translation was cut off. Try fewer lyrics at once.');
      const content = String(choice?.message?.content || '').trim();
      const parsed = parseTranslationContent(content);
      if (parsed.length !== batch.length) {
        throw new Error(`The translator returned ${parsed.length} lines for ${batch.length} lyric lines.`);
      }
      output.push(...parsed);
    }
    return output;
  }
}

function deeplLanguage(code: string): string {
  const normalized = (code || 'en').toLowerCase();
  const map: Record<string, string> = {
    en: 'EN-US',
    pt: 'PT-BR',
    zh: 'ZH-HANS',
    ja: 'JA',
    ko: 'KO',
    hi: 'HI',
    es: 'ES',
    fr: 'FR',
    de: 'DE',
    it: 'IT',
    ar: 'AR',
    ru: 'RU',
    tr: 'TR',
    id: 'ID',
    nl: 'NL',
    pl: 'PL',
    sv: 'SV',
    da: 'DA',
    fi: 'FI',
    no: 'NB',
    cs: 'CS',
    el: 'EL',
    he: 'HE',
    hu: 'HU',
    ro: 'RO',
    sk: 'SK',
    uk: 'UK',
    vi: 'VI',
    th: 'TH',
    ms: 'MS',
    bn: 'BN',
    ta: 'TA',
    te: 'TE',
    ur: 'UR',
  };
  return map[normalized] || normalized.toUpperCase();
}

function googleLanguage(code: string): string {
  const normalized = (code || 'en').toLowerCase();
  const map: Record<string, string> = {
    zh: 'zh-CN',
    pt: 'pt',
    en: 'en',
    hi: 'hi',
    es: 'es',
    fr: 'fr',
    de: 'de',
    ja: 'ja',
    ko: 'ko',
    ar: 'ar',
    ru: 'ru',
    tr: 'tr',
  };
  return map[normalized] || normalized;
}

function parseTranslationContent(content: string): string[] {
  const cleaned = content
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) return [];
  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return parsed.map((line) => String(line ?? ''));
    if (Array.isArray(parsed?.lines)) return parsed.lines.map((line: any) => String(line ?? ''));
  } catch {
    // Fall back to one-line-per-row below.
  }
  return cleaned.split(/\r?\n/).map((line) => line.replace(/^\s*\d+[.)]\s*/, ''));
}

export const lyricsService = new LyricsService();
