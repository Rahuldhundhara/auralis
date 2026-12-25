export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
  digest?: string;
}

export interface ReleaseLike {
  tag_name?: string;
  name?: string;
  body?: string;
  prerelease?: boolean;
  assets?: Array<{ name: string; browser_download_url: string; size: number; digest?: string | null }>;
}

export interface UpdateCandidate {
  version: string;
  tag: string;
  name: string;
  notes: string;
  asset: ReleaseAsset;
}

/** "v1.2.3-android" -> [1, 2, 3]; anything unparsable -> []. */
export function parseVersion(tag: string): number[] {
  const match = String(tag || '').match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return [];
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let index = 0; index < 3; index += 1) {
    const diff = (left[index] || 0) - (right[index] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export type LinuxAssetKind = 'appimage' | 'deb';

export function pickAsset(
  release: ReleaseLike,
  platform: string,
  preferredLinuxAsset?: LinuxAssetKind,
): ReleaseAsset | null {
  const assets = (release.assets || []).map((asset) => ({
    name: asset.name,
    url: asset.browser_download_url,
    size: asset.size || 0,
    digest: typeof asset.digest === 'string' ? asset.digest : undefined,
  }));
  const byExtension = (extensions: string[]) =>
    assets.find((asset) => extensions.some((ext) => asset.name.toLowerCase().endsWith(ext)));
  if (platform === 'linux') {
    if (preferredLinuxAsset === 'deb') {
      return byExtension(['.deb']) || byExtension(['.appimage']) || null;
    }
    return byExtension(['.appimage']) || byExtension(['.deb']) || null;
  }
  if (platform === 'win32') {
    const setup = assets.find(
      (asset) => /\.exe$/i.test(asset.name) && /setup|installer/i.test(asset.name),
    );
    if (setup) return setup;
    const nonPortable = assets.find(
      (asset) => /\.exe$/i.test(asset.name) && !/portable/i.test(asset.name),
    );
    return nonPortable || byExtension(['.exe']) || null;
  }
  if (platform === 'darwin') {
    return byExtension(['.dmg']) || byExtension(['.zip']) || null;
  }
  return null;
}

/** First (newest-listed) release that is newer than current and ships an
 *  installer for this platform. Android-only releases are skipped here. */
export function findUpdate(
  releases: ReleaseLike[],
  currentVersion: string,
  platform: string,
  preferredLinuxAsset?: LinuxAssetKind,
): UpdateCandidate | null {
  for (const release of releases || []) {
    if (release.prerelease) continue;
    const tag = String(release.tag_name || '');
    if (!parseVersion(tag).length) continue;
    if (compareVersions(tag, currentVersion) <= 0) continue;
    const asset = pickAsset(release, platform, preferredLinuxAsset);
    if (!asset) continue;
    return {
      version: parseVersion(tag).join('.'),
      tag,
      name: String(release.name || tag),
      notes: String(release.body || '').slice(0, 4000),
      asset,
    };
  }
  return null;
}
