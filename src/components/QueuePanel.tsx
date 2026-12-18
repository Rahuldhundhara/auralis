import { useEffect, useRef } from 'react';
import { ListMusic, MoreHorizontal, Radio, Trash2, X } from 'lucide-react';
import type { Track } from '@shared/types';
import { usePlayerStore } from '../stores/player';
import { useUiStore } from '../stores/ui';
import { formatDuration } from '../lib/format';
import { showTrackMenu } from '../lib/actions';
import { Artwork, EmptyState, IconButton, Spinner } from './primitives';

const LONG_PRESS_MS = 350;
const MOVE_CANCEL_PX = 8;
const EDGE_SCROLL_ZONE = 42;
const MAX_SCROLL_STEP = 15;

type PendingPress = {
  pointerId: number;
  row: HTMLElement;
  startX: number;
  startY: number;
  x: number;
  y: number;
  timer: number;
};

type DragItem = {
  row: HTMLElement;
  index: number;
  top: number;
  height: number;
};

type ActiveDrag = {
  pointerId: number;
  from: number;
  target: number;
  row: HTMLElement;
  ghost: HTMLElement;
  items: DragItem[];
  scroller: HTMLElement | null;
  initialScrollTop: number;
  pointerY: number;
  offsetY: number;
  rowHeight: number;
  raf: number;
};

function findScrollParent(element: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = element.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) {
      return node;
    }
    node = node.parentElement;
  }
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : null;
}

function scrollerBounds(scroller: HTMLElement): { top: number; bottom: number } {
  if (scroller === document.scrollingElement) {
    return { top: 0, bottom: window.innerHeight };
  }
  const rect = scroller.getBoundingClientRect();
  return { top: rect.top, bottom: rect.bottom };
}

function QueueRow({
  track,
  queueIndex,
  current,
}: {
  track: Track;
  queueIndex: number;
  current?: boolean;
}) {
  const activate = (event: React.SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const store = usePlayerStore.getState();
    if (current) store.toggle();
    else store.playAt(queueIndex);
  };
  return (
    <div
      className={`queue-row ${current ? 'is-current' : ''}`}
      data-queue-row="true"
      data-queue-index={queueIndex}
      data-queue-draggable={current ? undefined : 'true'}
      onClick={activate}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        showTrackMenu(track, event, { queueIndex });
      }}
    >
      <button type="button" className="queue-row-main" onClick={activate}>
        <Artwork src={track.thumbnail} alt={track.title} className="queue-art" />
        <span className="queue-text">
          <span className="queue-title">
            {current ? <span className="queue-current-dot" /> : null}
            {track.title}
          </span>
          <span className="queue-artist">{track.artists.map((artist) => artist.name).join(', ')}</span>
        </span>
        <span className="queue-duration">{track.duration > 0 ? formatDuration(track.duration) : ''}</span>
      </button>
      <div
        className="queue-row-actions"
        onClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.stopPropagation()}
      >
        <IconButton
          label="Remove from queue"
          size="xs"
          onClick={() => usePlayerStore.getState().removeQueueAt(queueIndex)}
        >
          <X size={14} />
        </IconButton>
        <IconButton label="More options" size="xs" onClick={(event) => showTrackMenu(track, event, { queueIndex })}>
          <MoreHorizontal size={15} />
        </IconButton>
      </div>
    </div>
  );
}

export function QueueList({ compact = false }: { compact?: boolean }) {
  const queue = usePlayerStore((state) => state.queue);
  const index = usePlayerStore((state) => state.index);
  const current = usePlayerStore((state) => state.current);
  const radio = usePlayerStore((state) => state.radio);
  const radioLoading = usePlayerStore((state) => state.radioLoading);
  const clearUpcoming = usePlayerStore((state) => state.clearUpcoming);
  const upcoming = queue.slice(index + 1);
  const hasList = queue.length > 0;
  const listRef = useRef<HTMLDivElement>(null);

  // Long-press drag-to-reorder. Pointer events cover touch, pen and mouse; a
  // non-passive touchmove listener keeps the list from scrolling once a row
  // has been picked up. Before the hold completes normal scrolling stays live.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;

    let pending: PendingPress | null = null;
    let drag: ActiveDrag | null = null;
    let suppressClickUntil = 0;

    const setDraggingClass = (active: boolean) => {
      document.documentElement.classList.toggle('queue-dragging', active);
      document.body.classList.toggle('queue-dragging', active);
    };

    const clearPending = () => {
      if (!pending) return;
      window.clearTimeout(pending.timer);
      pending = null;
    };

    const cleanupDrag = () => {
      if (!drag) return;
      window.cancelAnimationFrame(drag.raf);
      try {
        if (drag.row.hasPointerCapture(drag.pointerId)) drag.row.releasePointerCapture(drag.pointerId);
      } catch {
        // The pointer may already have been released by the browser.
      }
      drag.row.classList.remove('is-drag-source');
      for (const item of drag.items) {
        item.row.classList.remove('is-reorder-shifting');
        item.row.style.transform = '';
      }
      drag.ghost.remove();
      setDraggingClass(false);
      drag = null;
    };

    const updatePosition = (clientY: number) => {
      if (!drag) return;
      drag.pointerY = clientY;
      drag.ghost.style.top = `${clientY - drag.offsetY}px`;

      const scrollDelta = drag.scroller ? drag.scroller.scrollTop - drag.initialScrollTop : 0;
      // Reorder by the floating row's centre so the target doesn't depend on
      // where on the card the finger first landed.
      const probeY = clientY - drag.offsetY + drag.rowHeight / 2;
      const firstIndex = drag.items[0].index;
      const others = drag.items.filter((item) => item.row !== drag?.row);

      let slot = 0;
      for (const item of others) {
        const center = item.top - scrollDelta + item.height / 2;
        if (center < probeY) slot++;
        else break;
      }
      const target = Math.min(firstIndex + others.length, Math.max(firstIndex, firstIndex + slot));
      drag.target = target;

      // Rows between the source and the drop slot slide over to fill the
      // source gap and open a matching gap at the drop target.
      for (const item of drag.items) {
        if (item.row === drag.row) continue;
        let shift = 0;
        if (target > drag.from && item.index > drag.from && item.index <= target) {
          shift = -drag.rowHeight;
        } else if (target < drag.from && item.index >= target && item.index < drag.from) {
          shift = drag.rowHeight;
        }
        item.row.classList.add('is-reorder-shifting');
        item.row.style.transform = shift ? `translateY(${shift}px)` : '';
      }
    };

    const scrollTick = () => {
      if (!drag) return;
      const scroller = drag.scroller;
      if (scroller) {
        const bounds = scrollerBounds(scroller);
        const zone = Math.min(EDGE_SCROLL_ZONE, Math.max(30, (bounds.bottom - bounds.top) * 0.15));
        let step = 0;
        if (drag.pointerY < bounds.top + zone) {
          const ratio = Math.min(1, (bounds.top + zone - drag.pointerY) / zone);
          step = -Math.ceil(ratio * MAX_SCROLL_STEP);
        } else if (drag.pointerY > bounds.bottom - zone) {
          const ratio = Math.min(1, (drag.pointerY - (bounds.bottom - zone)) / zone);
          step = Math.ceil(ratio * MAX_SCROLL_STEP);
        }
        if (step !== 0) {
          const before = scroller.scrollTop;
          scroller.scrollTop = before + step;
          if (scroller.scrollTop !== before) updatePosition(drag.pointerY);
        }
      }
      drag.raf = window.requestAnimationFrame(scrollTick);
    };

    const beginDrag = (press: PendingPress) => {
      if (drag) return;
      const from = Number(press.row.dataset.queueIndex);
      if (!Number.isFinite(from)) return;
      const sourceRect = press.row.getBoundingClientRect();
      if (!sourceRect.height) return;
      const items: DragItem[] = Array.from(list.querySelectorAll<HTMLElement>('[data-queue-draggable="true"]')).map((row) => {
        const rect = row.getBoundingClientRect();
        return {
          row,
          index: Number(row.dataset.queueIndex),
          top: rect.top,
          height: rect.height,
        };
      });
      if (!items.some((item) => item.row === press.row)) return;

      const ghost = press.row.cloneNode(true) as HTMLElement;
      ghost.classList.remove('is-drag-source');
      ghost.classList.remove('is-reorder-shifting');
      ghost.classList.add('queue-drag-ghost');
      ghost.removeAttribute('data-queue-row');
      ghost.removeAttribute('data-queue-index');
      ghost.removeAttribute('data-queue-draggable');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.style.position = 'fixed';
      ghost.style.left = `${sourceRect.left}px`;
      ghost.style.top = `${sourceRect.top}px`;
      ghost.style.width = `${sourceRect.width}px`;
      ghost.style.height = `${sourceRect.height}px`;
      ghost.style.margin = '0';
      ghost.style.zIndex = '520';
      ghost.style.pointerEvents = 'none';
      ghost.style.boxSizing = 'border-box';
      document.body.appendChild(ghost);

      press.row.classList.add('is-drag-source');
      setDraggingClass(true);
      try {
        press.row.setPointerCapture(press.pointerId);
      } catch {
        // Window listeners still receive the drag if capture is unavailable.
      }
      try {
        navigator.vibrate?.(10);
      } catch {
        // Haptics are optional.
      }

      const scroller = findScrollParent(press.row);
      drag = {
        pointerId: press.pointerId,
        from,
        target: from,
        row: press.row,
        ghost,
        items,
        scroller,
        initialScrollTop: scroller ? scroller.scrollTop : 0,
        pointerY: press.y,
        offsetY: press.y - sourceRect.top,
        rowHeight: sourceRect.height,
        raf: 0,
      };
      clearPending();
      updatePosition(press.y);
      drag.raf = window.requestAnimationFrame(scrollTick);
    };

    const finishDrag = (commit: boolean) => {
      if (!drag) return;
      const { from, target } = drag;
      if (commit && target !== from) {
        usePlayerStore.getState().moveQueue(from, target);
        try {
          navigator.vibrate?.(8);
        } catch {
          // Haptics are optional.
        }
      }
      cleanupDrag();
      suppressClickUntil = Date.now() + 320;
      // A drag can end with a synthetic click on the row underneath; the
      // capture listener below swallows that one click so playback isn't
      // toggled when a track is dropped.
    };

    const onPointerDown = (event: PointerEvent) => {
      if (drag) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (!event.isPrimary) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.queue-row-actions')) return;
      const row = target.closest<HTMLElement>('[data-queue-row]');
      if (!row || !list.contains(row) || !row.hasAttribute('data-queue-draggable')) return;

      clearPending();
      const press: PendingPress = {
        pointerId: event.pointerId,
        row,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        timer: 0,
      };
      press.timer = window.setTimeout(() => {
        if (pending !== press) return;
        beginDrag(press);
      }, LONG_PRESS_MS);
      pending = press;
    };

    const onPointerMove = (event: PointerEvent) => {
      if (pending && event.pointerId === pending.pointerId) {
        pending.x = event.clientX;
        pending.y = event.clientY;
        if (Math.hypot(event.clientX - pending.startX, event.clientY - pending.startY) > MOVE_CANCEL_PX) {
          clearPending();
        }
        return;
      }
      if (drag && event.pointerId === drag.pointerId) {
        updatePosition(event.clientY);
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      if (pending && event.pointerId === pending.pointerId) clearPending();
      if (drag && event.pointerId === drag.pointerId) finishDrag(true);
    };

    const onPointerCancel = (event: PointerEvent) => {
      if (pending && event.pointerId === pending.pointerId) clearPending();
      if (drag && event.pointerId === drag.pointerId) finishDrag(false);
    };

    const onTouchMove = (event: TouchEvent) => {
      if (drag && event.cancelable) event.preventDefault();
    };

    const onClickCapture = (event: MouseEvent) => {
      if (Date.now() < suppressClickUntil) {
        suppressClickUntil = 0;
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const onContextMenuCapture = (event: MouseEvent) => {
      if (drag || pending || Date.now() < suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const onDragStart = (event: Event) => event.preventDefault();
    const onWindowBlur = () => finishDrag(false);

    list.addEventListener('pointerdown', onPointerDown);
    list.addEventListener('touchmove', onTouchMove, { passive: false });
    list.addEventListener('click', onClickCapture, true);
    list.addEventListener('contextmenu', onContextMenuCapture, true);
    list.addEventListener('dragstart', onDragStart);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      clearPending();
      cleanupDrag();
      list.removeEventListener('pointerdown', onPointerDown);
      list.removeEventListener('touchmove', onTouchMove);
      list.removeEventListener('click', onClickCapture, true);
      list.removeEventListener('contextmenu', onContextMenuCapture, true);
      list.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [hasList]);

  if (!queue.length) {
    return (
      <EmptyState
        compact
        icon={<ListMusic size={24} />}
        title="The queue is empty"
        message="Play an album or add songs to build your listening session."
      />
    );
  }

  return (
    <div ref={listRef} className={`queue-list ${compact ? 'is-compact' : ''}`}>
      {current ? (
        <section className="queue-section">
          <div className="queue-section-head">
            <span>Now playing</span>
            {radio ? (
              <span className="queue-radio">
                <Radio size={13} /> Radio
              </span>
            ) : null}
          </div>
          <QueueRow track={current} queueIndex={index} current />
        </section>
      ) : null}
      <section className="queue-section">
        <div className="queue-section-head">
          <span>Next up · {upcoming.length}</span>
          {upcoming.length ? (
            <button type="button" className="text-button" onClick={clearUpcoming}>
              Clear
            </button>
          ) : null}
        </div>
        {upcoming.length ? (
          upcoming.map((track, offset) => (
            <QueueRow key={`${track.id}-${index + 1 + offset}`} track={track} queueIndex={index + 1 + offset} />
          ))
        ) : radioLoading ? (
          <div className="queue-loading">
            <Spinner size={18} /> Finding more tracks for this radio…
          </div>
        ) : (
          <div className="queue-empty-line">
            {radio ? 'Radio will keep playing similar songs.' : 'Nothing else queued.'}
          </div>
        )}
      </section>
      {radio ? (
        <div className="queue-radio-note">
          <Radio size={15} />
          <span>This station keeps going with songs like “{current?.title}”.</span>
        </div>
      ) : null}
    </div>
  );
}

export function QueuePanel() {
  const open = useUiStore((state) => state.queueOpen);
  const setOpen = useUiStore((state) => state.setQueueOpen);
  const count = usePlayerStore((state) => state.queue.length);
  if (!open) return null;
  return (
    <div className="drawer-layer" onMouseDown={(event) => event.target === event.currentTarget && setOpen(false)}>
      <aside className="queue-drawer" role="dialog" aria-label="Queue">
        <header className="drawer-head">
          <div>
            <h2>Queue</h2>
            <span>{count} {count === 1 ? 'track' : 'tracks'}</span>
          </div>
          <IconButton label="Close queue" size="sm" onClick={() => setOpen(false)}>
            <X size={18} />
          </IconButton>
        </header>
        <div className="drawer-body">
          <QueueList />
        </div>
        <footer className="drawer-foot">
          <button
            type="button"
            className="text-button danger"
            onClick={() => {
              const state = usePlayerStore.getState();
              if (!state.queue.length) return;
              for (let index = state.queue.length - 1; index > state.index; index--) state.removeQueueAt(index);
            }}
          >
            <Trash2 size={14} /> Clear upcoming
          </button>
        </footer>
      </aside>
    </div>
  );
}
