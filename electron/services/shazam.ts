import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import type { RecognizeResult } from '../../shared/types';
import { streams, ffmpegPath, ytdlpPath } from './streams';
import { sessionStore, settingsStore } from './store';
import { transcribeSpeech } from './speech';
import { ytm } from './ytm';

const SAMPLE_RATE = 16_000;
const FFT_SIZE = 2048;
const FFT_OUTPUT_SIZE = FFT_SIZE / 2 + 1;
const MAX_PEAKS = 255;
const MAX_TIME_SECONDS = 12;
const RING_BUF_SIZE = 256;
const HANNING = new Float64Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  HANNING[i] = 0.5 * (1 - Math.cos((2 * Math.PI * (i + 1)) / 2049));
}

interface FrequencyPeak {
  fftPassNumber: number;
  peakMagnitude: number;
  correctedPeakFrequencyBin: number;
}

function fft(windowed: Float64Array): Float64Array {
  const n = windowed.length;
  const re = Float64Array.from(windowed);
  const im = new Float64Array(n);
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >>> 1;
    while (j & bit) {
      j ^= bit;
      bit >>>= 1;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >>> 1;
    const angle = -Math.PI / half;
    const baseRe = Math.cos(angle);
    const baseIm = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const u = start + k;
        const v = u + half;
        const evenRe = re[u];
        const evenIm = im[u];
        const oddRe = re[v] * wRe - im[v] * wIm;
        const oddIm = re[v] * wIm + im[v] * wRe;
        re[u] = evenRe + oddRe;
        im[u] = evenIm + oddIm;
        re[v] = evenRe - oddRe;
        im[v] = evenIm - oddIm;
        const nextRe = wRe * baseRe - wIm * baseIm;
        wIm = wRe * baseIm + wIm * baseRe;
        wRe = nextRe;
      }
    }
  }
  const scale = 1 / (1 << 17);
  const out = new Float64Array(FFT_OUTPUT_SIZE);
  for (let i = 0; i < FFT_OUTPUT_SIZE; i++) {
    const magnitude = (re[i] * re[i] + im[i] * im[i]) * scale;
    out[i] = magnitude < 1e-10 ? 1e-10 : magnitude;
  }
  return out;
}

function writeUInt32LE(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value >>> 0, 0);
  return buffer;
}

function writeInt32LE(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeInt32LE(value | 0, 0);
  return buffer;
}

/**
 * Microphone recordings are often much quieter than the music Shazam expects,
 * and the fingerprint's FFT threshold is absolute. Normalising the peak to a
 * healthy level makes quiet singing and distant speakers match far more often.
 */
function preparePcm(pcm: Buffer): Buffer {
  const samples = Math.floor(pcm.length / 2);
  if (samples < SAMPLE_RATE * 2.5) {
    throw new Error('The recording is too short. Listen for at least 3 seconds and try again.');
  }
  let peak = 0;
  let sumSquares = 0;
  for (let index = 0; index < samples; index++) {
    const value = pcm.readInt16LE(index * 2);
    const magnitude = Math.abs(value);
    if (magnitude > peak) peak = magnitude;
    sumSquares += value * value;
  }
  const rms = Math.sqrt(sumSquares / Math.max(1, samples));
  // Singing and distant speakers are much quieter than nearby music.
  // The old absolute peak gate rejected perfectly usable clips.
  if (peak < 60 || rms < 18) {
    throw new Error('The microphone did not pick up any sound. Move closer to the source and try again.');
  }
  if (peak >= 26000) return pcm;
  const gain = 24000 / peak;
  const output = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index++) {
    const value = Math.round(pcm.readInt16LE(index * 2) * gain);
    output.writeInt16LE(Math.max(-32768, Math.min(32767, value)), index * 2);
  }
  return output;
}

/**
 * Pure TypeScript port of the Shazam audio fingerprint used by the desktop
 * recognizer. Input must be mono 16-bit little-endian PCM at 16 kHz.
 */
export function generateSignature(pcm: Buffer): { uri: string; sampleMs: number } {
  if (!pcm.length || pcm.length % 2 !== 0) {
    throw new Error('Recognition audio must be non-empty 16-bit PCM.');
  }
  const input = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
  const samplesRing = new Int32Array(FFT_SIZE);
  let samplesPos = 0;
  const fftOutputs = Array.from({ length: RING_BUF_SIZE }, () => new Float64Array(FFT_OUTPUT_SIZE));
  let fftPos = 0;
  const spreadFfts = Array.from({ length: RING_BUF_SIZE }, () => new Float64Array(FFT_OUTPUT_SIZE));
  let spreadPos = 0;
  let spreadNumWritten = 0;
  let numSamples = 0;
  let totalPeaks = 0;
  const bandPeaks: FrequencyPeak[][] = [[], [], [], []];

  const doPeakSpreading = () => {
    const last = (fftPos - 1 + RING_BUF_SIZE) % RING_BUF_SIZE;
    const spread = Float64Array.from(fftOutputs[last]);
    for (let pos = 0; pos < FFT_OUTPUT_SIZE - 2; pos++) {
      spread[pos] = Math.max(spread[pos], spread[pos + 1], spread[pos + 2]);
    }
    for (let pos = 0; pos < FFT_OUTPUT_SIZE; pos++) {
      let maxValue = spread[pos];
      for (const offset of [-1, -3, -6]) {
        const idx = ((spreadPos + offset) % RING_BUF_SIZE + RING_BUF_SIZE) % RING_BUF_SIZE;
        const old = spreadFfts[idx][pos];
        if (old > maxValue) maxValue = old;
        spreadFfts[idx][pos] = maxValue;
      }
    }
    spreadFfts[spreadPos].set(spread);
    spreadPos = (spreadPos + 1) % RING_BUF_SIZE;
    spreadNumWritten++;
  };

  const doPeakRecognition = () => {
    const fftMinus46 = fftOutputs[(fftPos - 46 + RING_BUF_SIZE * 2) % RING_BUF_SIZE];
    const spreadMinus49 = spreadFfts[(spreadPos - 49 + RING_BUF_SIZE * 2) % RING_BUF_SIZE];
    const otherOffsets = [-53, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249];
    for (let binPos = 10; binPos < FFT_OUTPUT_SIZE - 8; binPos++) {
      const fftValue = fftMinus46[binPos];
      if (fftValue < 1 / 64 || fftValue < spreadMinus49[binPos]) continue;
      let maxNeighbor = 0;
      for (const offset of [-10, -7, -4, -3, 1, 2, 5, 8]) {
        const value = spreadMinus49[binPos + offset];
        if (value > maxNeighbor) maxNeighbor = value;
      }
      if (fftValue <= maxNeighbor) continue;
      for (const offset of otherOffsets) {
        const idx = ((spreadPos + offset) % RING_BUF_SIZE + RING_BUF_SIZE) % RING_BUF_SIZE;
        const value = spreadFfts[idx][binPos - 1];
        if (value > maxNeighbor) maxNeighbor = value;
      }
      if (fftValue <= maxNeighbor) continue;

      const fftNumber = spreadNumWritten - 46;
      const magnitude = Math.log(Math.max(1 / 64, fftValue)) * 1477.3 + 6144;
      const before = Math.log(Math.max(1 / 64, fftMinus46[binPos - 1])) * 1477.3 + 6144;
      const after = Math.log(Math.max(1 / 64, fftMinus46[binPos + 1])) * 1477.3 + 6144;
      const variation1 = magnitude * 2 - before - after;
      if (!variation1) continue;
      const variation2 = ((after - before) * 32) / variation1;
      const correctedBin = binPos * 64 + variation2;
      const frequency = correctedBin * ((SAMPLE_RATE / 2 / 1024) / 64);
      let band: number;
      if (frequency < 250) continue;
      else if (frequency < 520) band = 0;
      else if (frequency < 1450) band = 1;
      else if (frequency < 3500) band = 2;
      else if (frequency <= 5500) band = 3;
      else continue;
      bandPeaks[band].push({
        fftPassNumber: fftNumber,
        peakMagnitude: Math.trunc(magnitude),
        correctedPeakFrequencyBin: Math.trunc(correctedBin),
      });
      totalPeaks++;
    }
  };

  let offset = 0;
  while (offset + 128 <= input.length) {
    if (numSamples / SAMPLE_RATE >= MAX_TIME_SECONDS && totalPeaks >= MAX_PEAKS) break;
    numSamples += 128;
    for (let k = 0; k < 128; k++) {
      samplesRing[samplesPos] = input[offset + k];
      samplesPos = (samplesPos + 1) % FFT_SIZE;
    }
    const windowed = new Float64Array(FFT_SIZE);
    for (let i = 0; i < FFT_SIZE; i++) {
      windowed[i] = samplesRing[(samplesPos + i) % FFT_SIZE] * HANNING[i];
    }
    fftOutputs[fftPos].set(fft(windowed));
    fftPos = (fftPos + 1) % RING_BUF_SIZE;
    doPeakSpreading();
    if (spreadNumWritten >= 47) doPeakRecognition();
    offset += 128;
  }

  const chunks: Buffer[] = [];
  for (let band = 0; band < 4; band++) {
    const peaks = bandPeaks[band];
    if (!peaks.length) continue;
    const peakChunks: Buffer[] = [];
    let previous = 0;
    for (const peak of peaks) {
      const diff = peak.fftPassNumber - previous;
      if (diff >= 255) {
        peakChunks.push(Buffer.from([0xff]), writeInt32LE(peak.fftPassNumber));
        previous = peak.fftPassNumber;
      }
      const step = Buffer.alloc(5);
      step.writeUInt8(peak.fftPassNumber - previous, 0);
      step.writeUInt16LE(Math.max(0, Math.min(0xffff, peak.peakMagnitude)), 1);
      step.writeUInt16LE(Math.max(0, Math.min(0xffff, peak.correctedPeakFrequencyBin)), 3);
      peakChunks.push(step);
      previous = peak.fftPassNumber;
    }
    const peakBytes = Buffer.concat(peakChunks);
    chunks.push(writeUInt32LE(0x60030040 + band), writeUInt32LE(peakBytes.length), peakBytes);
    const pad = (4 - (peakBytes.length % 4)) % 4;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  const contents = Buffer.concat(chunks);
  const sizeMinusHeader = contents.length + 8;
  const samplesAndOffset = Math.trunc(numSamples + SAMPLE_RATE * 0.24);

  const header = Buffer.alloc(48);
  header.writeUInt32LE(0xcafe2580, 0);
  header.writeUInt32LE(0, 4);
  header.writeUInt32LE(sizeMinusHeader, 8);
  header.writeUInt32LE(0x94119c00, 12);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(0, 20);
  header.writeUInt32LE(0, 24);
  header.writeUInt32LE(3 << 27, 28);
  header.writeUInt32LE(0, 32);
  header.writeUInt32LE(0, 36);
  header.writeUInt32LE(samplesAndOffset, 40);
  header.writeUInt32LE((15 << 19) + 0x40000, 44);

  const full = Buffer.concat([
    header,
    writeUInt32LE(0x40000000),
    writeUInt32LE(contents.length + 8),
    contents,
  ]);
  const checksum = crc32(full.subarray(8)) >>> 0;
  full.writeUInt32LE(checksum, 4);
  return {
    uri: `data:audio/vnd.shazam.sig;base64,${full.toString('base64')}`,
    sampleMs: Math.round((numSamples / SAMPLE_RATE) * 1000),
  };
}

interface ShazamTrack {
  key?: string;
  title?: string;
  subtitle?: string;
  url?: string;
  isrc?: string;
  images?: { coverart?: string; coverarthq?: string };
  genres?: { primary?: string };
  sections?: Array<{ type?: string; text?: string; metadata?: Array<{ title?: string; text?: string }> }>;
  hub?: {
    providers?: Array<{ caption?: string; actions?: Array<{ uri?: string }> }>;
    options?: Array<{ type?: string; providername?: string; actions?: Array<{ uri?: string }> }>;
  };
}

function youtubeIdFromUri(uri?: string): string | undefined {
  if (!uri) return undefined;
  const byQuery = uri.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  if (byQuery) return byQuery[1];
  const byPath = uri.match(/\/watch\/([A-Za-z0-9_-]{11})/);
  if (byPath) return byPath[1];
  return /^[A-Za-z0-9_-]{11}$/.test(uri) ? uri : undefined;
}

function toResult(track: ShazamTrack, fallbackVideoId?: string): RecognizeResult {  const song = track.sections?.find((section) => section.type === 'SONG');
  const metadata = song?.metadata || [];
  const value = (name: string) => metadata.find((entry) => entry.title === name)?.text;
  const youtubeOption = track.hub?.options?.find((option) => /video/i.test(option.type || ''));
  const youtube = youtubeIdFromUri(youtubeOption?.actions?.[0]?.uri) || fallbackVideoId;
  const lyrics = track.sections?.find((section) => section.type === 'LYRICS')?.text;
  return {
    title: track.title || 'Unknown track',
    artist: track.subtitle || 'Unknown artist',
    album: value('Album'),
    coverArt: track.images?.coverarthq || track.images?.coverart,
    genre: track.genres?.primary,
    releaseDate: value('Released'),
    shazamUrl: track.url,
    youtubeVideoId: youtube,
    lyrics,
    matchedBy: 'fingerprint',
  };
}

/** Wrap mono 16-bit PCM in a minimal WAV container for ACRCloud. */
function wavFromPcm(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

interface AcrCloudTrack {
  title?: string;
  artists?: Array<{ name?: string }>;
  album?: { name?: string };
  release_date?: string;
  cover_art?: string;
  genres?: Array<{ name?: string }>;
  external_ids?: { isrc?: string; upc?: string };
  external_metadata?: { youtube?: { vid?: string } };
  score?: number;
}

function acrCloudResult(track: AcrCloudTrack): RecognizeResult {
  const artist = (track.artists || [])
    .map((entry) => entry.name)
    .filter(Boolean)
    .join(', ');
  return {
    title: track.title || 'Unknown track',
    artist: artist || 'Unknown artist',
    album: track.album?.name,
    coverArt: track.cover_art,
    genre: track.genres?.[0]?.name,
    releaseDate: track.release_date,
    youtubeVideoId: track.external_metadata?.youtube?.vid,
    matchedBy: 'humming',
  };
}

const USER_AGENTS = [
  'Dalvik/2.1.0 (Linux; U; Android 5.0.2; VS980 4G Build/LRX22G)',
  'Dalvik/1.6.0 (Linux; U; Android 4.4.2; SM-T210 Build/KOT49H)',
  'Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G920F Build/MMB29K)',
  'Dalvik/2.1.0 (Linux; U; Android 5.1.1; SM-P905V Build/LMY47X)',
  'Dalvik/2.1.0 (Linux; U; Android 5.0; SM-G900F Build/LRX21T)',
];
const TIMEZONES = ['Europe/Paris', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Asia/Dubai'];

let lastRequest = 0;
let lastLyricsAttempt = 0;
const cache = new Map<string, { at: number; result: RecognizeResult }>();

export class RecognitionService {
  private async request(uri: string, sampleMs: number): Promise<RecognizeResult> {
    const cacheKey = crypto.createHash('sha1').update(uri).digest('hex');
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < 5 * 60_000) return cached.result;
    const wait = Math.max(0, 1000 - (Date.now() - lastRequest));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    lastRequest = Date.now();

    const timestamp = Math.floor(Date.now() / 1000);
    const body = {
      geolocation: {
        altitude: 100 + Math.random() * 400,
        latitude: Math.random() * 180 - 90,
        longitude: Math.random() * 360 - 180,
      },
      signature: { samplems: sampleMs, timestamp, uri },
      timestamp,
      timezone: TIMEZONES[Math.floor(Math.random() * TIMEZONES.length)],
    };
    const url =
      `https://amp.shazam.com/discovery/v5/en/US/android/-/tag/${crypto.randomUUID().toUpperCase()}/${crypto.randomUUID()}` +
      '?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3';
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)],
          'Content-Language': 'en_US',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error: any) {
      throw new Error(`Could not reach Shazam: ${error?.message || error}`);
    }
    if (response.status === 429) throw new Error('Shazam rate limit reached. Try again in a moment.');
    if (response.status === 404) throw new Error('No match found. Try a longer or clearer clip.');
    if (!response.ok) throw new Error(`Shazam returned HTTP ${response.status}.`);
    const json: any = await response.json().catch(() => null);
    const track: ShazamTrack | undefined = json?.track;
    if (!track) throw new Error('No match found. Try a different part of the song.');
    const result = toResult(track);
    cache.set(cacheKey, { at: Date.now(), result });
    return result;
  }

  async fromPcm(pcm: Buffer): Promise<RecognizeResult> {
    const prepared = preparePcm(pcm);
    const config = settingsStore.get().recognition;

    /**
     * Shazam handles recorded music from any part of a track but cannot match
     * singing or humming. ACRCloud handles melody when a humming project is
     * configured. As a last resort, transcribed sung words are searched on
     * YouTube Music — this is the only option that can identify a melody when
     * neither ACRCloud credentials nor a fingerprint match is available.
     */
    const lyricsFallback = async (): Promise<RecognizeResult | null> => {
      const seconds = prepared.length / 2 / SAMPLE_RATE;
      if (seconds < 6 || Date.now() - lastLyricsAttempt < 7_000) return null;
      lastLyricsAttempt = Date.now();
      return this.fromLyrics(prepared);
    };
    const reportFailure = (error: unknown): never => {
      const message = String((error as any)?.message || error);
      if (/no match/i.test(message) && prepared.length / 2 / SAMPLE_RATE >= 6) {
        throw new Error(
          'No audio match. For singing or humming, add ACRCloud keys in Settings → Integrations, ' +
            'or enable lyric matching with an OpenAI-compatible speech key in Settings → Lyrics.',
        );
      }
      throw error;
    };

    if (config?.acrcloudHost && config.acrcloudAccessKey && config.acrcloudAccessSecret) {
      try {
        return await this.acrcloud(prepared, config);
      } catch (error: any) {
        const message = String(error?.message || error);
        // Misconfiguration must be visible; a plain "no match" still gets a
        // second chance with Shazam for recorded (non-hummed) audio.
        if (/rejected the credentials|ACRCloud:|Invalid|signature/i.test(message)) throw error;
        try {
          return await this.shazam(prepared);
        } catch (shazamError) {
          const match = await lyricsFallback().catch(() => null);
          if (match) return match;
          return reportFailure(shazamError);
        }
      }
    }
    try {
      return await this.shazam(prepared);
    } catch (error) {
      const match = await lyricsFallback().catch(() => null);
      if (match) return match;
      return reportFailure(error);
    }
  }

  /** Transcribe sung words and find the song by its lyrics. */
  private async fromLyrics(pcm: Buffer): Promise<RecognizeResult | null> {
    const speech = settingsStore.get().translation;
    if (!speech?.openaiApiKey?.trim()) return null;
    const wav = wavFromPcm(pcm);
    const bytes = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer;
    const transcript = await transcribeSpeech(bytes, 'audio/wav');
    const phrase = transcript
      .replace(/[^\p{L}\p{N}\s'’-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const words = phrase.split(' ').filter(Boolean);
    if (words.length < 4 || phrase.length < 14) return null;
    const queries = Array.from(new Set([phrase, words.slice(0, 10).join(' ')]));
    for (const query of queries) {
      try {
        const results = await ytm.search(query, 'songs');
        const track = results.songs.find((song) => song.title && song.artists?.length);
        if (!track) continue;
        return {
          title: track.title,
          artist: track.artists.map((artist) => artist.name).filter(Boolean).join(', ') || 'Unknown artist',
          album: track.album?.name,
          coverArt: track.thumbnail,
          youtubeVideoId: track.id,
          lyrics: phrase,
          matchedBy: 'lyrics',
        };
      } catch {
        // A search failure should not hide a valid transcription; try the
        // shortened query or fall back to the original recognition error.
      }
    }
    return null;
  }

  private async shazam(pcm: Buffer): Promise<RecognizeResult> {
    const { uri, sampleMs } = generateSignature(pcm);
    return this.request(uri, sampleMs || 12000);
  }

  /**
   * ACRCloud's humming project recognises melodies that are sung, hummed or
   * whistled — something spectral fingerprinting (Shazam) cannot do. The API
   * is the same /v1/identify endpoint; the console project type selects the
   * humming engine.
   */
  private async acrcloud(
    pcm: Buffer,
    config: { acrcloudHost: string; acrcloudAccessKey: string; acrcloudAccessSecret: string },
  ): Promise<RecognizeResult> {
    const host = config.acrcloudHost.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (!host) throw new Error('ACRCloud host is missing.');
    const endpoint = '/v1/identify';
    const timestamp = Math.floor(Date.now() / 1000);
    const stringToSign = `POST\n${endpoint}\n${config.acrcloudAccessKey}\naudio\n${timestamp}`;
    const signature = crypto
      .createHmac('sha1', config.acrcloudAccessSecret)
      .update(stringToSign)
      .digest('base64');
    const wav = wavFromPcm(pcm);
    const bytes = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer;
    const form = new FormData();
    form.append('access_key', config.acrcloudAccessKey);
    form.append('data_type', 'audio');
    form.append('signature_version', '1');
    form.append('signature', signature);
    form.append('sample_bytes', String(wav.length));
    form.append('timestamp', String(timestamp));
    form.append('sample', new Blob([bytes], { type: 'audio/wav' }), 'sample.wav');

    let response: Response;
    try {
      response = await fetch(`https://${host}${endpoint}`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error: any) {
      throw new Error(`Could not reach ACRCloud: ${error?.message || error}`);
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('ACRCloud rejected the credentials. Check the host, access key and secret in Settings → Integrations.');
    }
    if (!response.ok) throw new Error(`ACRCloud returned HTTP ${response.status}.`);
    const json: any = await response.json().catch(() => null);
    const code = Number(json?.status?.code);
    if (Number.isFinite(code) && code !== 0) {
      if (code === 1001) throw new Error('No match found. Try a longer, clearer part of the melody.');
      const message = json?.status?.msg || 'Unknown error';
      throw new Error(`ACRCloud: ${message} (code ${code}).`);
    }
    const metadata = json?.metadata || {};
    const track: AcrCloudTrack | undefined =
      metadata.humming?.[0] || metadata.music?.[0] || metadata.custom_files?.[0];
    if (!track?.title) throw new Error('No match found. Try a longer, clearer part of the melody.');
    return acrCloudResult(track);
  }

  async fromFile(file: string): Promise<RecognizeResult> {
    if (!fs.existsSync(file)) throw new Error('That audio file could not be found.');
    const pcm = await this.decodeToPcm(file);
    return this.fromPcm(pcm);
  }

  async fromVideoId(videoId: string): Promise<RecognizeResult> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auralis-recognize-'));
    const args = [
      '--no-warnings',
      '--no-playlist',
      '-f',
      'bestaudio/best',
      '-o',
      path.join(dir, 'sample.%(ext)s'),
    ];
    const cookie = sessionStore.cookie;
    if (cookie) {
      const cookiePath = path.join(dir, 'cookies.txt');
      const lines = ['# Netscape HTTP Cookie File'];
      for (const part of cookie.split(';')) {
        const idx = part.indexOf('=');
        if (idx <= 0) continue;
        lines.push(`.youtube.com\tTRUE\t/\tTRUE\t${Math.floor(Date.now() / 1000) + 86400}\t${part.slice(0, idx).trim()}\t${part.slice(idx + 1).trim()}`);
      }
      fs.writeFileSync(cookiePath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
      args.push('--cookies', cookiePath);
    }
    args.push(`https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`);
    try {
      // Downloading first (instead of letting yt-dlp pipe a network URL into
      // ffmpeg) avoids a crash in some static ffmpeg builds when reading HTTPS.
      await run(ytdlpPath(), args, 180_000);
      const file = fs.readdirSync(dir).find((name) => name.startsWith('sample.'));
      if (!file) throw new Error('Could not download a clip for recognition.');
      const pathName = path.join(dir, file);
      const pcm = await this.decodeToPcm(pathName, 10).catch(() => this.decodeToPcm(pathName, 0));
      return this.fromPcm(pcm);
    } finally {
      fs.rm(dir, { recursive: true, force: true }, () => {});
    }
  }

  private decodeToPcm(file: string, startSeconds = 0): Promise<Buffer> {
    const ffmpeg = ffmpegPath();
    if (!ffmpeg) {
      throw new Error(
        process.platform === 'win32'
          ? 'ffmpeg is required for audio recognition. Place ffmpeg.exe next to yt-dlp.exe.'
          : 'FFmpeg is required for audio recognition. Install it on PATH or place the ffmpeg binary in the app\'s bin folder.',
      );
    }
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      const child = spawn(ffmpeg, [
        '-hide_banner',
        '-loglevel',
        'error',
        ...(startSeconds > 0 ? ['-ss', String(startSeconds)] : []),
        '-t',
        '12',
        '-i',
        file,
        '-ac',
        '1',
        '-ar',
        String(SAMPLE_RATE),
        '-f',
        's16le',
        'pipe:1',
      ], { windowsHide: true });
      child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0 || !chunks.length) {
          reject(new Error(stderr.trim() || 'ffmpeg could not decode that audio.'));
          return;
        }
        resolve(Buffer.concat(chunks));
      });
    });
  }
}

function run(binary: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(binary, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, _stdout, stderr) => {
      if (error) reject(new Error((stderr || error.message || '').trim().split(/\r?\n/).slice(-3).join(' ')));
      else resolve();
    });
  });
}

export const recognition = new RecognitionService();

// Keep TypeScript from flagging the import as unused while retaining the helper
// for future audio decoding paths.
void streams;
