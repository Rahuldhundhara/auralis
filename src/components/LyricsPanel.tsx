import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Languages, LocateFixed, RefreshCw, Search } from 'lucide-react';
import type { LyricsLine, LyricsResult, Track } from '@shared/types';
import { useAppStore } from '../stores/app';
import { getAudioPosition, isSeeking, usePlayerStore } from '../stores/player';
import { useUiStore } from '../stores/ui';
import { toast } from '../stores/ui';
import { fetchLyrics, onLyricsUpgrade, peekLyrics } from '../lib/lyricsCache';
import { Button, EmptyState, IconButton, Spinner } from './primitives';

function activeLineIndex(lines: LyricsLine[], position: number): number {
  if (!lines.length) return -1;
  let active = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const time = lines[index].time;
    if (Number.isFinite(time) && time <= position) active = index;
    else break;
  }
  return active;
}

/**
 * Defence in depth for the panel: even if a stale or malformed cache entry
 * says "synced", only highlight lines that actually carry a credible, ordered
 * timeline for this song. Plain or untrusted lyrics always render static.
 */
function hasUsableSync(result: LyricsResult | null, duration: number): boolean {
  if (!result?.synced) return false;
  const meaningful = result.lines.filter((line) => line.text.trim());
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
  if (invalid > 1 || zero > 1 || positive < 1) return false;
  if (positive / meaningful.length < 0.8) return false;
  const distinct = new Set(meaningful.map((line) => Math.round(line.time * 100) / 100));
  if (distinct.size < 2) return false;
  if (duration > 30 && maxTime > duration + Math.max(12, duration * 0.08)) return false;
  // Corrupt provider timelines can pack several lyric lines into a fraction of
  // a second. Never highlight lines that no human could sing that quickly.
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

/**
 * During a seek the store holds an optimistic target while the stream catches
 * up. Follow that target for the instant jump, then hand control back to the
 * real audio clock as soon as the media lands near it.
 */
function currentLyricPosition(): number {
  const audio = getAudioPosition();
  if (!isSeeking()) return audio;
  const target = usePlayerStore.getState().position;
  return Number.isFinite(audio) && audio > 0 && Math.abs(audio - target) <= 0.35 ? audio : target;
}

/**
 * Prefer the provider's real line end. Only fall back to the next line start
 * for sources that ship line-level LRC without explicit ends.
 */
function lineEndTime(lines: LyricsLine[], index: number): number {
  const line = lines[index];
  // Find the next real lyric line without allocating a sliced array on every
  // animation frame. Long lyrics are sampled at 60 Hz, so avoiding this
  // garbage matters for keeping playback smooth.
  let nextTime = Number.NaN;
  for (let next = index + 1; next < lines.length; next += 1) {
    const candidate = lines[next];
    if (candidate.time > line.time + 0.02 && !candidate.background && !candidate.agent) {
      nextTime = candidate.time;
      break;
    }
  }
  const ownEnd = Number.isFinite(line.end as number) && (line.end as number) > line.time
    ? (line.end as number)
    : Number.NaN;
  const fallback = Number.isFinite(nextTime) ? nextTime : line.time + 5;
  const end = Number.isFinite(ownEnd) ? Math.min(ownEnd, fallback) : fallback;
  return end > line.time + 0.02 ? end : line.time + 5;
}

function overlapRatio(a: LyricsResult | null, b: LyricsResult | null): number {
  if (!a || !b) return 0;
  const texts = new Set(a.lines.map((line) => line.text.trim().toLowerCase()).filter(Boolean));
  let lineMatches = 0;
  for (const line of b.lines) {
    if (texts.has(line.text.trim().toLowerCase())) lineMatches += 1;
  }
  const lineOverlap = texts.size ? lineMatches / texts.size : 0;
  // Caption providers split lines differently from catalogue lyrics while
  // singing the same words. Fall back to a token-set comparison so a synced
  // exact-caption upgrade is not discarded just because line breaks differ.
  const tokens = (result: LyricsResult) =>
    new Set(
      result.lines
        .flatMap((line) => line.text.toLowerCase().split(/[^\p{L}\p{N}']+/gu))
        .filter((word) => word.length > 1),
    );
  const left = tokens(a);
  const right = tokens(b);
  if (!left.size || !right.size) return lineOverlap;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return Math.max(lineOverlap, shared / Math.min(left.size, right.size));
}

export function LyricsPanel({ track, active = true }: { track?: Track; active?: boolean }) {
  // Do not subscribe to `position` here. Playback writes it several times a
  // second; re-rendering every lyric line on each tick made the UI compete
  // with audio decoding. The animation-frame loop reads the media clock
  // directly and only re-renders when the active line changes.
  const playing = usePlayerStore((state) => state.playing);
  const ended = usePlayerStore((state) => state.ended);
  const duration = usePlayerStore((state) => state.duration);
  const endedRef = useRef(ended);
  endedRef.current = ended;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const settings = useAppStore((state) => state.settings);
  const initialCache = peekLyrics(track);
  const [result, setResult] = useState<LyricsResult | null>(initialCache?.result ?? null);
  const [loading, setLoading] = useState(!initialCache);
  const [error, setError] = useState<string | undefined>();
  const [translations, setTranslations] = useState<string[]>([]);
  const [translating, setTranslating] = useState(false);
  const [translationError, setTranslationError] = useState<string | undefined>();
  const [view, setView] = useState<'both' | 'original' | 'translated'>('both');
  const [follow, setFollow] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(follow);
  followRef.current = follow;
  const resultRef = useRef(result);
  resultRef.current = result;
  const lineRefs = useRef<Array<HTMLDivElement | null>>([]);
  // Highlight is React state so a player-driven re-render can never wipe it.
  const [highlight, setHighlight] = useState({ line: -1, gap: false, finished: false });
  const syncRef = useRef({ position: Number.NaN, line: -1, gap: false, finished: false });
  const autoTranslatedRef = useRef('');
  const translationAppliedRef = useRef('');
  const loadRequestRef = useRef(0);
  const translateRequestRef = useRef(0);

  const cancelTranslation = () => {
    translateRequestRef.current += 1;
    setTranslating(false);
    setTranslations([]);
    setTranslationError(undefined);
    autoTranslatedRef.current = '';
    translationAppliedRef.current = '';
  };

  const load = async (force = false) => {
    if (!track) return;
    const requestId = ++loadRequestRef.current;
    cancelTranslation();
    if (!force) {
      const cached = peekLyrics(track);
      if (cached) {
        setResult(cached.result);
        setError(undefined);
        setLoading(false);
        setFollow(true);
        return;
      }
    }
    setLoading(true);
    setError(undefined);
    try {
      const data = await fetchLyrics(track, force);
      if (requestId !== loadRequestRef.current) return;
      setResult(data);
      setFollow(true);
    } catch (err: any) {
      if (requestId !== loadRequestRef.current) return;
      setError(err?.message || 'Could not load lyrics.');
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (!active || !track) return;
    loadRequestRef.current += 1;
    cancelTranslation();
    const cached = peekLyrics(track);
    setError(undefined);
    if (cached) {
      setResult(cached.result);
      setLoading(false);
      setFollow(true);
      return;
    }
    setResult(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, track?.id, track?.title]);

  // A stale line-level result must not pin the panel for 30 minutes. The cache
  // refreshes once in the background and pushes a word-timed result here.
  useEffect(() => {
    if (!track) return;
    return onLyricsUpgrade((upgradedTrack, upgraded) => {
      if (upgradedTrack.id !== track.id) return;
      // Never swap captions for a different song mid-play, and never carry
      // translations indexed against the old line layout into the new result.
      if (overlapRatio(resultRef.current, upgraded) < 0.6) return;
      cancelTranslation();
      setResult(upgraded);
      if (!usePlayerStore.getState().playing) setFollow(true);
    });
  }, [track?.id]);

  /**
   * Highlight the whole line from its provider timestamp to the provider's end
   * timestamp. Position comes straight from the audio clock (or the optimistic
   * seek target); there is no separate animation and no per-word timing.
   */
  const applyPosition = useCallback((position: number, force = false) => {
    const current = resultRef.current;
    if (!current?.lines.length || !hasUsableSync(current, durationRef.current)) return;
    const lines = current.lines;
    const state = syncRef.current;
    const finished =
      endedRef.current || (durationRef.current > 0 && position >= durationRef.current - 0.05);
    const jump = force || !Number.isFinite(state.position) || Math.abs(position - state.position) > 1.2;
    const active = finished ? lines.length - 1 : activeLineIndex(lines, position);
    const gap = !finished && active >= 0 && position >= lineEndTime(lines, active);
    const lineChanged = active !== state.line;
    const gapChanged = gap !== state.gap;
    const finishedChanged = finished !== state.finished;

    if (force || lineChanged || gapChanged || finishedChanged) {
      setHighlight({ line: active, gap, finished });
    }
    state.position = position;
    state.line = active;
    state.gap = gap;
    state.finished = finished;

    if (!followRef.current || active < 0 || (!lineChanged && !jump)) return;
    const container = scrollRef.current;
    const element = lineRefs.current[active];
    if (!container || !element) return;
    // Rect math keeps the active line centred even when the panel is nested in
    // a dialog. Seeks and large jumps snap; normal line changes glide.
    const containerRect = container.getBoundingClientRect();
    const elementRect = element.getBoundingClientRect();
    // Scroll exactly with the audio clock. Native smooth scrolling lags behind
    // fast line changes, so the active line is centred immediately instead.
    const target =
      container.scrollTop +
      (elementRect.top - containerRect.top) -
      container.clientHeight * 0.4 +
      elementRect.height / 2;
    container.scrollTo({ top: Math.max(0, target), behavior: 'auto' });
  }, []);

  useEffect(() => {
    syncRef.current = { position: Number.NaN, line: -1, gap: false, finished: false };
    setHighlight({ line: -1, gap: false, finished: false });
    lineRefs.current.length = result?.lines.length ?? 0;
    const next = currentLyricPosition();
    applyPosition(
      Number.isFinite(next) && next > 0 ? next : usePlayerStore.getState().position,
      true,
    );
  }, [result, view, translations, ended, duration, applyPosition]);

  // Seek/skip/pause write the store synchronously. Apply the same tick instead
  // of waiting for the next animation frame so highlighting never trails audio.
  useEffect(
    () =>
      usePlayerStore.subscribe((state, previous) => {
        if (state.position === previous.position && state.ended === previous.ended) return;
        const jumped = Math.abs(state.position - previous.position) > 1.2;
        // A seek should snap lyrics back into follow mode even if the user
        // had scrolled away earlier.
        if (jumped) setFollow(true);
        const next = currentLyricPosition();
        applyPosition(next, jumped || state.ended !== previous.ended);
      }),
    [applyPosition],
  );

  useEffect(() => {
    if (!active) return;
    const next = currentLyricPosition();
    applyPosition(next, true);
  }, [active, playing, ended, duration, applyPosition]);

  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const tick = () => {
      // Read the media clock every animation frame. State is only committed
      // when the active line actually changes, so this is cheap and removes
      // the extra 30Hz sampling lag.
      if (!document.hidden) {
        const next = currentLyricPosition();
        if (Math.abs(next - syncRef.current.position) >= 0.004) applyPosition(next, false);
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    const onVisible = () => {
      if (document.hidden) return;
      const next = currentLyricPosition();
      applyPosition(next, true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, applyPosition]);

  const synced = hasUsableSync(result, duration);
  // Translations are requested by line text, not by a permanent index. If a
  // quality upgrade reflows the lines, keep each translation on its own line.
  const translationByText = new Map(
    result?.lines.map((line, index) => [line.text.trim().toLowerCase(), translations[index] || ''] as const) ?? [],
  );

  const translate = async () => {
    if (!result) return;
    const sourceResult = result;
    const requestId = ++translateRequestRef.current;
    const marker = `${track?.id || ''}:${settings.translation.provider}:${settings.translation.targetLanguage}`;
    setTranslating(true);
    setTranslationError(undefined);
    try {
      const response = await window.auralis.lyrics.translate(
        sourceResult.lines.map((line) => line.text),
        settings.translation.targetLanguage,
      );
      if (requestId !== translateRequestRef.current || resultRef.current !== sourceResult) return;
      if (!response.lines.length) throw new Error('The translator returned no lyrics.');
      setTranslations(response.lines);
      autoTranslatedRef.current = marker;
      translationAppliedRef.current = marker;
      setView('both');
      toast(`Translated with ${response.provider}.`, 'success');
    } catch (err: any) {
      if (requestId !== translateRequestRef.current || resultRef.current !== sourceResult) return;
      const message = err?.message || String(err);
      setTranslationError(message);
      toast(`Translation failed: ${message}`, 'error');
    } finally {
      if (requestId === translateRequestRef.current) setTranslating(false);
    }
  };

  const translationReady =
    settings.translation.enabled &&
    (settings.translation.provider === 'google'
      ? true
      : settings.translation.provider === 'deepl'
        ? Boolean(settings.translation.deeplApiKey.trim())
        : Boolean(settings.translation.openaiApiKey.trim()));

  useEffect(() => {
    if (!result?.lines.length || !translationReady) return;
    const marker = `${track?.id || ''}:${settings.translation.provider}:${settings.translation.targetLanguage}`;
    if (translationAppliedRef.current === marker && translations.length) {
      autoTranslatedRef.current = marker;
      return;
    }
    if (translations.length && translationAppliedRef.current !== marker) {
      // The translation provider or target language changed. Drop the old
      // translations immediately and let the current language take over.
      translateRequestRef.current += 1;
      setTranslations([]);
      setTranslating(false);
      setTranslationError(undefined);
      autoTranslatedRef.current = '';
      translationAppliedRef.current = '';
    }
    if (autoTranslatedRef.current === marker) return;
    autoTranslatedRef.current = marker;
    void translate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    result,
    translations.length,
    translationReady,
    settings.translation.provider,
    settings.translation.targetLanguage,
    track?.id,
  ]);

  if (!track) {
    return (
      <EmptyState
        icon={<LocateFixed size={26} />}
        title="Nothing playing"
        message="Start a song and its lyrics will appear here."
      />
    );
  }

  return (
    <div className="lyrics-panel">
      <div className={`lyrics-toolbar ${!follow ? 'is-visible' : ''}`}>
        <div className="lyrics-meta">
          {result?.provider ? <span className="lyrics-provider">{result.provider}</span> : null}
          {result && !synced ? <span className="lyrics-provider is-muted">Unsynced</span> : null}
        </div>
        <div className="lyrics-actions">
          {synced && !follow ? (
            <Button variant="ghost" size="sm" icon={<LocateFixed size={15} />} onClick={() => setFollow(true)}>
              Follow
            </Button>
          ) : null}
          {translations.length ? (
            <>
              <div className="lyrics-view-toggle" role="group" aria-label="Lyrics language view">
                {(['original', 'both', 'translated'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={view === mode ? 'is-active' : ''}
                    aria-pressed={view === mode}
                    onClick={() => setView(mode)}
                  >
                    {mode === 'original' ? 'Original' : mode === 'both' ? 'Both' : 'Translated'}
                  </button>
                ))}
              </div>
              <IconButton
                label="Hide translation"
                size="sm"
                active
                onClick={() => {
                  translateRequestRef.current++;
                  setTranslations([]);
                  setTranslationError(undefined);
                  setTranslating(false);
                  setView('both');
                }}
              >
                <Languages size={17} />
              </IconButton>
            </>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              icon={translating ? <Spinner size={15} /> : <Languages size={15} />}
              onClick={() => void translate()}
              disabled={translating || !result}
              title={
                settings.translation.provider === 'google'
                  ? 'Translate lyrics (built-in)'
                  : settings.translation.provider === 'deepl'
                    ? 'Translate with DeepL'
                    : 'Translate with OpenAI'
              }
            >
              {translating ? 'Translating…' : translationError ? 'Retry translation' : 'Translate'}
            </Button>
          )}
          <IconButton label="Refresh lyrics" size="sm" onClick={() => void load(true)} disabled={loading}>
            <RefreshCw size={16} className={loading ? 'spin' : ''} />
          </IconButton>
        </div>
      </div>

      {translationError ? (
        <div className="lyrics-translation-error" role="status">
          <span>{translationError}</span>
          <button type="button" className="text-button" onClick={() => void translate()} disabled={translating}>
            Retry
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="lyrics-loading">
          <Spinner size={22} />
          <span>Finding lyrics…</span>
        </div>
      ) : error ? (
        <EmptyState icon={<Search size={24} />} title="Lyrics unavailable" message={error} compact />
      ) : !result ? (
        <EmptyState
          icon={<Search size={24} />}
          title="No lyrics found"
          message="Try adding or reordering providers in Settings → Lyrics, or search the web for this song."
          compact
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void window.auralis.app.openExternal(
                  `https://www.google.com/search?q=${encodeURIComponent(`${track.title} ${track.artists.map((a) => a.name).join(' ')} lyrics`)}`,
                )
              }
            >
              Search the web
            </Button>
          }
        />
      ) : (
        <div
          ref={scrollRef}
          className={`lyrics-scroll ${synced ? 'is-synced' : 'is-plain'}`}
          onWheel={() => {
            if (synced) setFollow(false);
          }}
        >
          <div className="lyrics-spacer" />
          {result.lines.map((line, lineIndex) => {
            const translation = line.translation || translationByText.get(line.text.trim().toLowerCase()) || '';
            const showOriginal = view !== 'translated' || !translation;
            const lineState = synced
              ? highlight.finished || lineIndex < highlight.line
                ? 'is-past'
                : lineIndex === highlight.line
                  ? highlight.gap
                    ? 'is-past'
                    : 'is-current is-active'
                  : 'is-upcoming'
              : '';
            return (
              <div
                key={`${line.time}-${lineIndex}`}
                ref={(element) => {
                  lineRefs.current[lineIndex] = element;
                }}
                className={`lyric-line ${lineState} ${line.background ? 'is-background' : ''} ${line.agent ? 'has-agent' : ''}`}
                aria-current={synced && lineIndex === highlight.line && !highlight.gap ? 'true' : undefined}
                onClick={() => {
                  if (synced) usePlayerStore.getState().seek(Math.max(0, line.time - 0.1));
                }}
              >
                {line.agent ? <span className="lyric-agent">{line.agent}</span> : null}
                {showOriginal ? <span className="lyric-text">{line.text || '♪'}</span> : null}
                {line.romanized && showOriginal ? <span className="lyric-romanized">{line.romanized}</span> : null}
                {translation && view !== 'original' ? (
                  <span className={`lyric-translation ${view === 'translated' ? 'is-primary' : ''}`}>{translation}</span>
                ) : null}
              </div>
            );
          })}
          <div className="lyrics-spacer" />
          <div className="lyrics-credit">
            Lyrics from {result.provider}
            {!settings.translation.enabled && translations.length === 0
              ? ' · Add a translation provider in Settings → Lyrics'
              : ''}
          </div>
        </div>
      )}

      {ended ? (
        <div className="lyrics-ended" role="status" aria-live="polite">
          <span className="lyrics-ended-mark" aria-hidden="true">
            <Check size={16} />
          </span>
          <span className="lyrics-ended-copy">
            <strong>Song ended</strong>
            <span>Press play to listen again.</span>
          </span>
          <span className="lyrics-ended-bars" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
        </div>
      ) : null}
    </div>
  );
}
