import type { EqSettings } from '@shared/types';
import { useAppStore } from '../stores/app';
import { flattenEq } from './eqPresets';

type EqPatch = Partial<EqSettings> | ((eq: EqSettings) => EqSettings);

/**
 * One write path for every equalizer surface. The app store remains the single
 * source of truth, so the Settings card, player-bar popover and audio graph all
 * observe the same update in the same tick.
 */
export function updateEqualizer(patch: EqPatch): EqSettings {
  const current = useAppStore.getState().settings.eq;
  const next = typeof patch === 'function' ? patch(current) : { ...current, ...patch };
  void useAppStore.getState().updateSettings({ eq: next });
  return next;
}

export function resetEqualizer(): EqSettings {
  return updateEqualizer((eq) => flattenEq(eq));
}
