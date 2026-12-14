import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, RotateCcw, SlidersVertical, X } from 'lucide-react';
import { useAppStore } from '../stores/app';
import { navigate } from '../stores/nav';
import { applyPreset, EQ_FREQUENCIES, EQ_PRESETS, isPresetActive } from '../lib/eqPresets';
import { resetEqualizer, updateEqualizer } from '../lib/equalizer';
import { IconButton, Range } from './primitives';

interface PopoverPosition {
  left: number;
  bottom: number;
  width: number;
}

export function EqualizerControl() {
  const eq = useAppStore((state) => state.settings.eq);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<PopoverPosition>({ left: 12, bottom: 104, width: 620 });
  const triggerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const highlighted = eq.enabled;
  const activePreset = EQ_PRESETS.find((preset) => isPresetActive(eq, preset));

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(620, window.innerWidth - 24);
      const left = Math.min(Math.max(12, rect.right - width), Math.max(12, window.innerWidth - width - 12));
      const bottom = Math.max(12, window.innerHeight - rect.top + 10);
      setPosition({ left, bottom, width });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || cardRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const setBand = (index: number, value: number) => {
    updateEqualizer((current) => {
      const bands = [...current.bands];
      bands[index] = value;
      return { ...current, bands };
    });
  };

  const openSoundOptions = () => {
    setOpen(false);
    navigate({ page: 'settings', tab: 'playback' });
  };

  return (
    <>
      <div className="eq-trigger-wrap" ref={triggerRef}>
        <IconButton
          label={highlighted ? 'Equalizer on' : 'Equalizer'}
          className={`eq-trigger ${open ? 'is-open' : ''}`}
          active={highlighted}
          size="sm"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
        >
          <SlidersVertical size={18} />
          {highlighted ? <span className="eq-trigger-dot" aria-hidden="true" /> : null}
        </IconButton>
      </div>
      {open
        ? createPortal(
            <div
              id={panelId}
              ref={cardRef}
              className="eq-popover"
              role="dialog"
              aria-label="Equalizer"
              style={{ left: position.left, bottom: position.bottom, width: position.width }}
            >
              <div className="eqp-head">
                <div className="eqp-title-group">
                  <span className="eqp-kicker">
                    <SlidersVertical size={13} /> Sound control
                  </span>
                  <h3>
                    Equalizer
                    <span className={`eqp-state ${eq.enabled ? 'is-live' : ''}`}>
                      {eq.enabled ? activePreset?.label || 'Custom' : 'Bypassed'}
                    </span>
                  </h3>
                </div>
                <div className="eqp-head-actions">
                  <button type="button" className="eqp-reset" onClick={() => resetEqualizer()}>
                    <RotateCcw size={13} />
                    Reset
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={eq.enabled}
                    aria-label="Enable equalizer"
                    className={`eqp-switch ${eq.enabled ? 'is-on' : ''}`}
                    onClick={() => updateEqualizer({ enabled: !eq.enabled })}
                  >
                    <span>{eq.enabled ? 'On' : 'Off'}</span>
                    <i aria-hidden="true" />
                  </button>
                  <IconButton label="Close equalizer" size="sm" onClick={() => setOpen(false)}>
                    <X size={16} />
                  </IconButton>
                </div>
              </div>

              <div className="eqp-preset-head">
                <span>Presets</span>
                <span>Same presets as Settings</span>
              </div>
              <div className="eqp-presets" role="group" aria-label="Equalizer presets">
                {EQ_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`eqp-preset ${isPresetActive(eq, preset) ? 'is-active' : ''}`}
                    onClick={() => updateEqualizer((current) => applyPreset(current, preset))}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className={`eqp-band-grid ${eq.enabled ? '' : 'is-bypassed'}`}>
                {EQ_FREQUENCIES.map((frequency, index) => {
                  const gain = eq.bands[index] || 0;
                  return (
                    <div className="eqp-band" key={frequency}>
                      <span className="eqp-band-value">
                        {gain > 0 ? '+' : ''}
                        {gain.toFixed(1)}
                      </span>
                      <Range
                        className="eqp-range"
                        min={-12}
                        max={12}
                        step={0.5}
                        value={gain}
                        onValueChange={(value) => setBand(index, value)}
                        aria-label={`${frequency} Hz`}
                      />
                      <span className="eqp-frequency">{frequency >= 1000 ? `${frequency / 1000}k` : frequency}</span>
                    </div>
                  );
                })}
              </div>

              <div className="eqp-foot">
                <span>10 bands · ±12 dB · changes apply instantly</span>
                <button type="button" className="eqp-advanced" onClick={openSoundOptions}>
                  Playback settings
                  <ArrowUpRight size={14} />
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
