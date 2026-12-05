import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Clock, Download, Loader2, RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { useUpdaterStore } from '../stores/updater';
import { Button, Modal } from './primitives';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '';
  return `${formatBytes(bytesPerSecond)}/s`;
}

function inlineMarkdown(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={index}>{part.slice(2, -2)}</strong>;
    return part.replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  });
}

/** Small markdown renderer so GitHub release notes read like notes, not source. */
function ReleaseNotes({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  let key = 0;

  const flushBullets = () => {
    if (!bullets.length) return;
    const items = bullets;
    bullets = [];
    blocks.push(
      <ul key={`list-${key++}`}>
        {items.map((item, index) => (
          <li key={index}>{inlineMarkdown(item)}</li>
        ))}
      </ul>,
    );
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      flushBullets();
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) {
      flushBullets();
      blocks.push(
        <strong className="update-notes-heading" key={`heading-${key++}`}>
          {inlineMarkdown(line.replace(/^#{1,6}\s+/, ''))}
        </strong>,
      );
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      bullets.push(line.replace(/^[-*]\s+/, ''));
      continue;
    }
    flushBullets();
    blocks.push(<p key={`paragraph-${key++}`}>{inlineMarkdown(line)}</p>);
  }
  flushBullets();

  return <div className="update-notes-body">{blocks}</div>;
}

export function UpdateDialog() {
  const state = useUpdaterStore((store) => store.state);
  const open = useUpdaterStore((store) => store.dialogOpen);
  const setOpen = useUpdaterStore((store) => store.setDialogOpen);
  const download = useUpdaterStore((store) => store.download);
  const install = useUpdaterStore((store) => store.install);
  const snooze = useUpdaterStore((store) => store.snooze);
  const [now, setNow] = useState(() => Date.now());
  const [countdown, setCountdown] = useState<number | null>(null);
  const autoInstall = useRef(false);
  const installStarted = useRef(false);

  const update = state?.update ?? null;
  const phase = state?.phase ?? 'idle';

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const insideSkipWindow = Boolean(
    update && state?.skippedVersion === update.version && state.skippedUntil && state.skippedUntil > now,
  );
  const mandatory = Boolean(
    update && state?.skippedVersion === update.version && state.skippedUntil && state.skippedUntil <= now,
  );

  // When a user-started download completes, restart automatically after a short
  // countdown instead of making them press another button.
  useEffect(() => {
    // Development builds can download for QA but never replace themselves.
    if (phase !== 'ready' || state?.mode === 'development' || !autoInstall.current || countdown !== null) return;
    setCountdown(6);
  }, [phase, countdown, state?.mode]);

  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      setCountdown(null);
      autoInstall.current = false;
      if (installStarted.current) return;
      installStarted.current = true;
      void install();
      return;
    }
    const timer = window.setTimeout(() => setCountdown((value) => (value === null ? null : value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, install]);

  useEffect(() => {
    if (phase === 'available' || phase === 'downloading' || phase === 'error') {
      installStarted.current = false;
    }
  }, [phase]);

  const notes = useMemo(() => {
    const body = update?.notes?.trim();
    if (!body) return 'Bug fixes, playback improvements and small polish for this release.';
    return body;
  }, [update?.notes]);

  if (!update) return null;

  const dismissible =
    !mandatory &&
    (phase === 'available' || phase === 'ready' || phase === 'error');
  const handleClose = () => {
    if ((phase === 'available' || phase === 'error') && !mandatory) {
      if (!insideSkipWindow) void snooze();
      else setOpen(false);
      return;
    }
    if (phase === 'ready' && !mandatory) {
      autoInstall.current = false;
      setCountdown(null);
      setOpen(false);
      return;
    }
    setOpen(false);
  };

  const startDownload = () => {
    autoInstall.current = true;
    setCountdown(null);
    setOpen(true);
    void download();
  };

  const restartNow = () => {
    autoInstall.current = false;
    setCountdown(null);
    if (installStarted.current) return;
    installStarted.current = true;
    void install();
  };

  const title =
    phase === 'installing'
      ? 'Installing update'
      : phase === 'downloading'
        ? 'Downloading update'
        : phase === 'ready'
          ? 'Restart to finish'
          : mandatory
            ? 'Update required'
            : 'Update available';

  const subtitle =
    phase === 'installing'
      ? 'Auralis will reopen automatically in a moment.'
      : `You are on v${state?.currentVersion || ''} · Auralis ${update.version} is the latest release.`;

  const progress = state?.progress;
  const percent = phase === 'ready' ? 100 : Math.max(0, Math.min(100, progress?.percent || 0));

  const footer =
    phase === 'downloading' ? (
      <Button variant="primary" disabled icon={<Loader2 size={16} className="spin" />}>
        Downloading {percent.toFixed(0)}%
      </Button>
    ) : phase === 'installing' ? (
      <Button variant="primary" disabled icon={<Loader2 size={16} className="spin" />}>
        Installing…
      </Button>
    ) : phase === 'ready' ? (
      <>
        {countdown !== null ? <span className="update-restart-note">Restarting in {countdown}s…</span> : null}
        {countdown === null && !mandatory ? (
          <Button variant="ghost" onClick={handleClose}>
            Later
          </Button>
        ) : null}
        <Button variant="primary" icon={<RefreshCw size={16} />} onClick={restartNow}>
          {countdown !== null ? 'Restart now' : 'Restart & install'}
        </Button>
      </>
    ) : phase === 'error' ? (
      <>
        {!mandatory ? (
          <Button variant="ghost" onClick={() => (insideSkipWindow ? setOpen(false) : void snooze())}>
            {insideSkipWindow ? 'Later' : 'Skip for 24 hours'}
          </Button>
        ) : null}
        <Button variant="primary" icon={<RefreshCw size={16} />} onClick={startDownload}>
          Try again
        </Button>
      </>
    ) : mandatory ? (
      <Button variant="primary" icon={<Download size={16} />} onClick={startDownload}>
        Update now
      </Button>
    ) : (
      <>
        <Button variant="ghost" onClick={handleClose}>
          {insideSkipWindow ? 'Later' : 'Skip for 24 hours'}
        </Button>
        <Button variant="primary" icon={<Download size={16} />} onClick={startDownload}>
          Update now
        </Button>
      </>
    );

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={title}
      subtitle={subtitle}
      footer={footer}
      width={520}
      className="update-modal"
      dismissible={dismissible}
    >
      <div className="update-version-row">
        <span className="update-version-pill">v{state?.currentVersion}</span>
        <ArrowRight size={15} />
        <span className="update-version-pill is-new">v{update.version}</span>
        <span className="update-size">{formatBytes(update.size)}</span>
        <span className="update-mode">
          <ShieldCheck size={13} /> SHA-256 verified
        </span>
      </div>

      {mandatory ? (
        <div className="update-required-note">
          <Clock size={16} />
          <span>You skipped this update more than 24 hours ago. Installing it is now required.</span>
        </div>
      ) : null}

      {phase === 'downloading' || phase === 'ready' ? (
        <div className="update-progress-block">
          <div className="update-progress-head">
            <span>{phase === 'ready' ? 'Download complete' : 'Downloading the new version…'}</span>
            <strong>{percent.toFixed(0)}%</strong>
          </div>
          <div className="update-progress-track">
            <span style={{ width: `${percent}%` }} />
          </div>
          <div className="update-progress-meta">
            <span>
              {formatBytes(progress?.transferred || 0)} of {formatBytes(progress?.total || update.size)}
            </span>
            <span>{phase === 'downloading' ? formatSpeed(progress?.bytesPerSecond || 0) : 'Ready to install'}</span>
          </div>
        </div>
      ) : null}

      {phase === 'error' && state?.error ? (
        <div className="update-error-note">
          <RefreshCw size={15} />
          <span>{state.error}</span>
        </div>
      ) : null}

      <div className="update-notes">
        <div className="update-notes-label">
          <Sparkles size={14} />
          What&apos;s new
        </div>
        <ReleaseNotes text={notes} />
      </div>

      <p className="update-footnote">
        {state?.mode === 'portable'
          ? 'The portable app will be replaced in place and reopened automatically.'
          : 'The installer downloads inside Auralis, installs silently, then reopens the app.'}
      </p>
    </Modal>
  );
}
