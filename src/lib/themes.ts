import type { ThemeMode, ThemePresetId } from '@shared/types';

export interface ThemePreset {
  id: ThemePresetId;
  name: string;
  description: string;
  theme: ThemeMode;
  accent: string;
  /** Two colours used by the preview chip in Settings. */
  swatch: [string, string];
}

/**
 * Named looks for the whole app. The first one is the original Auralis look
 * and stays the default for every new/updated installation.
 */
export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'auralis',
    name: 'Auralis',
    description: 'The original emerald look',
    theme: 'dark',
    accent: '#10b981',
    swatch: ['#10b981', '#0b0e12'],
  },
  {
    id: 'midnight',
    name: 'Midnight',
    description: 'Deep blue, easy on the eyes',
    theme: 'dark',
    accent: '#60a5fa',
    swatch: ['#60a5fa', '#0a0f1a'],
  },
  {
    id: 'violet',
    name: 'Violet',
    description: 'Soft purple night mode',
    theme: 'dark',
    accent: '#a78bfa',
    swatch: ['#a78bfa', '#0f0b19'],
  },
  {
    id: 'sunset',
    name: 'Sunset',
    description: 'Warm coral highlights',
    theme: 'dark',
    accent: '#fb7185',
    swatch: ['#fb7185', '#170b10'],
  },
  {
    id: 'mono',
    name: 'Mono',
    description: 'Clean silver and graphite',
    theme: 'dark',
    accent: '#d4d4d8',
    swatch: ['#d4d4d8', '#0d0d0f'],
  },
];

export const DEFAULT_THEME_PRESET: ThemePresetId = 'auralis';

export function findThemePreset(id: string | undefined): ThemePreset | undefined {
  return THEME_PRESETS.find((preset) => preset.id === id);
}
