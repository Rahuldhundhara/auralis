import { tracksFromPage } from './actions';
import { currentTasteProfile } from './recommendations';

const SONGS_CACHE_KEY = 'auralis.dailyNudgeSongs.v2';
const SONGS_TTL = 24 * 60 * 60 * 1000;

interface NudgeSong {
  title: string;
  artist: string;
}

const CHEESY_LINES: string[] = [
  'Uski yaad aa rahi hai? 🥺 Aao milke yaad karein {artist} ke gaano ke saath 🎧',
  'Missing someone? 💭 Ek gaana, hazaar yaadein… {artist} on loop! 🎶',
  'Dil udaas hai? 💔 {artist} ke sur tere dil ko sukoon denge ✨',
  'Aaj mood kuch zyada hi filmy hai 🎬 {artist} playlist on kar do! 🍿',
  'Ek chai ☕ aur {artist} ke gaane 🎵 — perfect evening sorted! 🌇',
  'Yaadein fresh karne ka time aa gaya 💌 {artist} suno, sukoon pao 🕊️',
  'Breakup ho ya makeup ho 😌 {artist} har phase ka banda hai! 🎧',
  'Akele ho? 🚶 {artist} tumhare saath hai is playlist me ❤️',
  'Energy low hai? ⚡ {artist} ka ek gaana aur battery 100% 🔋',
  'Raat ke 2 baje wali feeling 🌙 {artist} sunte hue sab sahi lagega ✨',
  'Purani yaadein, naye sur 🎼 {artist} ke saath trip par chalo! 🛣️',
  'Tumhare dil ki playlist ready hai 💖 {artist} on repeat, please! 🔁',
  'Muskurahat missing hai? 😊 {artist} ka ek gaana kaafi hai 🎶',
  'Long drive ho ya long wait 🚗 {artist} har safar ka saathi hai 🎧',
  'Aaj khud ko thoda pamper karo 🛁 {artist} + tum = perfect combo ✨',
  'Gaon ki yaad aa rahi hai? 🏡 {artist} ke gaane dil ko chhu jayenge 💛',
];

/** The 06:00 slot gets its own sunrise lines, not the late-night cheesy ones. */
const MORNING_LINES: string[] = [
  'Good morning! ☀️ Chai, sukoon aur {artist} — din shuru karo 🎧',
  'Utho, muskurao, gaana lagao 😄 {artist} se morning boost!',
  'Subah ki pehli dhun 🎵 {artist} ke saath aaj ka din bright karo ✨',
  'Aaj ka mood set karo 🎶 {artist} ka gaana, nayi energy ⚡',
  'Morning playlist ready hai ☕ {artist} ke saath din shuru! 🎵',
  'Aankhein kholo, headphones lagao 🎧 {artist} ka fresh morning mix ready hai!',
];

function artistNames(): string[] {
  return currentTasteProfile().artists.map((a) => a.name).filter(Boolean);
}

function readSongCache(): NudgeSong[] | undefined {
  try {
    const raw = localStorage.getItem(SONGS_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { at: number; songs: NudgeSong[] };
    if (Date.now() - parsed.at > SONGS_TTL || !Array.isArray(parsed.songs)) return undefined;
    return parsed.songs;
  } catch {
    return undefined;
  }
}

function writeSongCache(songs: NudgeSong[]) {
  try {
    localStorage.setItem(SONGS_CACHE_KEY, JSON.stringify({ at: Date.now(), songs }));
  } catch {
    // best effort
  }
}

async function fetchSongCandidates(): Promise<NudgeSong[]> {
  const seen = new Set<string>();
  const songs: NudgeSong[] = [];
  const add = (title: string, artist: string) => {
    const t = title.trim();
    const a = artist.trim();
    if (!t) return;
    const key = `${t.toLowerCase()}::${a.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    songs.push({ title: t, artist: a || 'Auralis picks' });
  };

  const [chartsResult, freshResult] = await Promise.allSettled([
    window.auralis.yt.charts(),
    window.auralis.yt.newReleases(),
  ]);
  const charts = chartsResult.status === 'fulfilled' ? chartsResult.value : undefined;
  const fresh = freshResult.status === 'fulfilled' ? freshResult.value : undefined;
  if (charts) {
    const chartTracks = tracksFromPage(charts).filter(
      (track) => track.id && track.type === 'song' && (track.duration || 0) > 30,
    );
    for (const track of chartTracks.slice(0, 10)) {
      add(track.title, (track.artists || []).map((a) => a.name).join(', '));
    }
  }
  if (fresh) {
    for (const shelf of fresh.shelves || []) {
      for (const item of shelf.items || []) {
        if (item.type !== 'single' && item.type !== 'album' && item.type !== 'ep') continue;
        const artist = String(item.subtitle || '').split('•').slice(1).join('•').trim();
        add(String(item.title || ''), artist);
        if (songs.length >= 20) break;
      }
      if (songs.length >= 20) break;
    }
  }
  return songs;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return Promise.race([
    promise,
    new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), ms)),
  ]);
}

export interface NotificationMessages {
  morning: string[];
  day: string[];
}

/**
 * Rotating notification messages: cheesy Hinglish lines (with the listener's
 * favourite artist) mixed with whatever is trending / newly released in India
 * right now. The 06:00 slot gets sunrise-only lines. Falls back to the native
 * built-in lines when offline.
 */
export async function buildDailyMessages(): Promise<NotificationMessages> {
  let artist = 'Arijit Singh';
  try {
    artist = artistNames()[0] || artist;
  } catch {
    // Keep the default.
  }

  const morning = MORNING_LINES.map((line) => line.replaceAll('{artist}', artist));
  const lines = CHEESY_LINES.map((line) => line.replaceAll('{artist}', artist));

  let songs = readSongCache();
  if (songs === undefined) {
    songs = (await withTimeout(fetchSongCandidates(), 8000)) || [];
    // Cache even an empty result (negative cache) so a failed fetch retries
    // daily instead of on every launch and competing with playback.
    writeSongCache(songs);
  }

  const songLines = songs.slice(0, 12).map((song, index) =>
    index % 3 === 2
      ? `✨ Naya gaana alert! “${song.title}” by ${song.artist} 🎶 Pehle sunne walon me shamil ho jao!`
      : `🔥 India me abhi ye chal raha hai: “${song.title}” — ${song.artist} 🎧 Aao sunte hain!`,
  );

  return { morning, day: [...lines, ...songLines] };
}
