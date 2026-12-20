import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  Info,
  Loader2,
  Music2,
  Sparkles,
  X,
} from 'lucide-react';
import { create } from 'zustand';
import { initials } from '../lib/format';
import { artworkFallback, displayArtwork, proxiedArtwork } from '../lib/image';

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  active?: boolean;
  variant?: 'ghost' | 'surface' | 'accent' | 'danger';
  children: ReactNode;
}

export function IconButton({
  label,
  size = 'md',
  active,
  variant = 'ghost',
  children,
  className = '',
  ...props
}: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`icon-btn icon-btn-${size} icon-btn-${variant} ${active ? 'is-active' : ''} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  children,
  className = '',
  ...props
}: ButtonProps) {
  return (
    <button type="button" className={`btn btn-${variant} btn-${size} ${className}`} {...props}>
      {icon}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Artwork                                                             */
/* ------------------------------------------------------------------ */

export function Artwork({
  src,
  alt,
  round,
  className = '',
  style,
  size,
  eager,
}: {
  src?: string;
  alt: string;
  round?: boolean;
  className?: string;
  style?: CSSProperties;
  size?: number;
  eager?: boolean;
}) {
  const direct = displayArtwork(src);
  const proxy = proxiedArtwork(src);
  // Highest-resolution CDN image first, then smaller renditions if a video
  // has no HD thumbnail, then the local proxy for anything the CDN refuses.
  const variants = useMemo(() => {
    const list: string[] = [];
    let current = direct;
    while (current) {
      if (!list.includes(current)) list.push(current);
      const next = artworkFallback(current);
      if (!next || next === current) break;
      current = next;
    }
    if (proxy && !list.includes(proxy)) list.push(proxy);
    return list;
  }, [direct, proxy]);
  const [attemptState, setAttemptState] = useState<{ key?: string; attempt: number }>({
    key: src,
    attempt: 0,
  });
  const attempt = attemptState.key === src ? attemptState.attempt : 0;
  const resolved = attempt < variants.length ? variants[attempt] : undefined;
  const imgRef = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(false);

  // Reset quality and load flags when the cover changes.
  useEffect(() => {
    setAttemptState({ key: src, attempt: 0 });
    setLoaded(false);
    const image = imgRef.current;
    if (image?.complete && image.naturalWidth > 0) setLoaded(true);
  }, [src]);

  return (
    <div
      className={`artwork ${round ? 'is-round' : ''} ${className}`}
      style={{ ...(size ? { width: size, height: size } : {}), ...style }}
    >
      {resolved ? (
        <img
          key={resolved}
          ref={imgRef}
          src={resolved}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={eager ? 'high' : 'auto'}
          decoding="async"
          draggable={false}
          className={loaded ? 'is-loaded' : ''}
          onLoad={() => setLoaded(true)}
          onError={() => {
            // Try the next quality variant, then the local proxy, and only
            // show initials if every real source genuinely failed.
            const next = Math.min(attempt + 1, variants.length);
            setAttemptState({ key: src, attempt: next });
            setLoaded(false);
          }}
        />
      ) : null}
      {/* The skeleton sits *behind* the image while it loads, so switching
          tracks never flashes a placeholder over a cover that is already in
          the cache. The initials fallback only appears when the artwork is
          genuinely missing or failed. */}
      {resolved && !loaded ? (
        <div className="artwork-skeleton" aria-hidden="true" />
      ) : null}
      {!resolved ? (
        <div className="artwork-fallback" aria-hidden="true">
          <span>{initials(alt)}</span>
          <Music2 size={18} />
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Range slider                                                        */
/* ------------------------------------------------------------------ */

interface RangeProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onValueChange: (value: number) => void;
  showFill?: boolean;
  buffer?: number;
}

export function Range({
  value,
  min = 0,
  max = 1,
  step = 0.01,
  onValueChange,
  className = '',
  style,
  buffer,
  ...props
}: RangeProps) {
  const percent = max > min ? ((value - min) / (max - min)) * 100 : 0;
  const bufferPercent =
    typeof buffer === 'number' && max > min ? ((buffer - min) / (max - min)) * 100 : percent;
  const inputRef = useRef<HTMLInputElement>(null);

  const paint = (next: number) => {
    const input = inputRef.current;
    if (!input) return;
    const pct = max > min ? ((next - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--range-fill', `${Math.min(100, Math.max(0, pct))}%`);
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const next = Number(event.target.value);
    paint(next);
    onValueChange(next);
  };

  const handleKeyboardSeek = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const next = Math.min(max, Math.max(min, value + (max - min) * (event.key === 'ArrowRight' ? 0.05 : -0.05)));
    handleChange({ target: { value: String(next) } } as React.ChangeEvent<HTMLInputElement>);
    event.currentTarget.focus();
  };

  return (
    <input
      ref={inputRef}
      type="range"
      className={`range ${className}`}
      min={min}
      max={max}
      step={step}
      value={Number.isFinite(value) ? value : 0}
      onChange={handleChange}
      onKeyDown={handleKeyboardSeek}
      style={{
        ['--range-fill' as any]: `${Math.min(100, Math.max(0, percent))}%`,
        ['--range-buffer' as any]: `${Math.min(100, Math.max(0, bufferPercent))}%`,
        ...style,
      }}
      {...props}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Misc                                                                */
/* ------------------------------------------------------------------ */

export function Spinner({ size = 18, className = '' }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={`spin ${className}`} aria-label="Loading" />;
}

export function ExplicitBadge() {
  return (
    <span className="explicit-badge" title="Explicit">
      E
    </span>
  );
}

export function Chips({
  items,
  selected,
  onSelect,
}: {
  items: string[];
  selected: string;
  onSelect: (value: string) => void;
}) {
  return (
    <div className="chips" role="tablist">
      {items.map((item) => (
        <button
          type="button"
          key={item}
          role="tab"
          aria-selected={selected === item}
          className={`chip ${selected === item ? 'is-selected' : ''}`}
          onClick={() => onSelect(item)}
        >
          {item}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  message,
  action,
  compact,
}: {
  icon?: ReactNode;
  title: string;
  message?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty-state ${compact ? 'is-compact' : ''}`}>
      <div className="empty-icon">{icon || <Music2 size={26} />}</div>
      <h3>{title}</h3>
      {message ? <p>{message}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return <div className={`skeleton ${className}`} style={style} />;
}

export function PageSkeleton() {
  return (
    <div className="page-skeleton">
      <Skeleton className="skeleton-title" />
      <div className="skeleton-row">
        {Array.from({ length: 5 }).map((_, index) => (
          <div className="skeleton-card" key={index}>
            <Skeleton className="skeleton-art" />
            <Skeleton className="skeleton-line" />
            <Skeleton className="skeleton-line short" />
          </div>
        ))}
      </div>
      <Skeleton className="skeleton-title small" />
      <div className="skeleton-list">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton className="skeleton-list-row" key={index} />
        ))}
      </div>
    </div>
  );
}

export function ErrorPanel({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="error-panel">
      <AlertCircle size={28} />
      <div>
        <h3>Something went wrong</h3>
        <p>{message}</p>
      </div>
      {retry ? (
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = 480,
  className = '',
  dismissible = true,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  className?: string;
  dismissible?: boolean;
}) {
  const id = useId();
  useEffect(() => {
    if (!open || !dismissible) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose, dismissible]);
  if (!open) return null;
  return createPortal(
    <div
      className="modal-layer"
      role="presentation"
      onMouseDown={(event) => {
        if (dismissible && event.target === event.currentTarget) onClose();
      }}
    >
      <div className={`modal ${className}`} role="dialog" aria-modal="true" aria-labelledby={id} style={{ width }}>
        <div className="modal-head">
          <div>
            {title ? <h2 id={id}>{title}</h2> : null}
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {dismissible ? (
            <IconButton label="Close" onClick={onClose} size="sm">
              <X size={18} />
            </IconButton>
          ) : null}
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

import { useUiStore } from '../stores/ui';

export function Toasts() {
  const toasts = useUiStore((state) => state.toasts);
  const dismiss = useUiStore((state) => state.dismissToast);
  if (!toasts.length) return null;
  return createPortal(
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((item) => (
        <div className={`toast toast-${item.kind}`} key={item.id}>
          <div className="toast-icon">
            {item.kind === 'success' ? <Check size={16} /> : item.kind === 'error' ? <AlertCircle size={16} /> : item.kind === 'info' ? <Info size={16} /> : <Sparkles size={16} />}
          </div>
          <span>{item.message}</span>
          {item.action ? (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                item.action?.onClick();
                dismiss(item.id);
              }}
            >
              {item.action.label}
            </button>
          ) : null}
          <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => dismiss(item.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Context menu                                                        */
/* ------------------------------------------------------------------ */

import type { MenuItem } from '../stores/ui';

export function ContextMenu() {
  const menu = useUiStore((state) => state.menu);
  const close = useUiStore((state) => state.closeMenu);
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [submenu, setSubmenu] = useState<number | null>(null);

  useEffect(() => {
    if (!menu) return;
    setPosition({ x: menu.x, y: menu.y });
    setSubmenu(null);
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [menu, close]);

  useEffect(() => {
    if (!menu || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const x = Math.min(menu.x, window.innerWidth - rect.width - 12);
    const y = Math.min(menu.y, window.innerHeight - rect.height - 12);
    setPosition({ x: Math.max(8, x), y: Math.max(8, y) });
  }, [menu]);

  if (!menu) return null;

  const renderItem = (item: MenuItem, index: number) => {
    if (item.separator) return <div className="menu-sep" key={`sep-${index}`} />;
    const Icon = item.icon;
    return (
      <div className="menu-item-wrap" key={`${item.label}-${index}`} onMouseEnter={() => setSubmenu(item.submenu?.length ? index : null)}>
        <button
          type="button"
          className={`menu-item ${item.danger ? 'is-danger' : ''} ${item.disabled ? 'is-disabled' : ''}`}
          disabled={item.disabled}
          onClick={() => {
            if (item.disabled) return;
            item.onClick?.();
            if (!item.submenu?.length) close();
          }}
        >
          <span className="menu-icon">{Icon ? <Icon size={16} /> : item.checked ? <Check size={16} /> : null}</span>
          <span className="menu-label">{item.label}</span>
          {item.submenu?.length ? <span className="menu-arrow">›</span> : null}
        </button>
        {item.submenu?.length && submenu === index ? (
          <div className="submenu">
            {item.submenu.map((child, childIndex) => renderItem(child, childIndex))}
          </div>
        ) : null}
      </div>
    );
  };

  return createPortal(
    <div
      ref={ref}
      className="context-menu"
      style={{ left: position.x, top: position.y }}
      role="menu"
      onContextMenu={(event) => event.preventDefault()}
    >
      {menu.items.map(renderItem)}
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Lightweight store for scroll restoration                            */
/* ------------------------------------------------------------------ */

interface ScrollState {
  positions: Record<string, number>;
  setPosition: (key: string, value: number) => void;
}

export const useScrollStore = create<ScrollState>((set) => ({
  positions: {},
  setPosition: (key, value) => set((state) => ({ positions: { ...state.positions, [key]: value } })),
}));
