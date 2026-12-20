import { Rocket } from 'lucide-react';
import { useUpdateStore } from '../stores/update';
import { Button, Modal } from './primitives';
import { formatBytes } from '../lib/format';

export function UpdateGate() {
  const info = useUpdateStore((state) => state.info);
  const gateOpen = useUpdateStore((state) => state.gateOpen);
  const phase = useUpdateStore((state) => state.phase);
  const progress = useUpdateStore((state) => state.progress);
  const error = useUpdateStore((state) => state.error);
  const startDownload = useUpdateStore((state) => state.startDownload);
  const install = useUpdateStore((state) => state.install);

  if (!info || !gateOpen) return null;

  const busy = phase === 'downloading' || phase === 'installing';

  return (
    <Modal
      open
      onClose={() => {}}
      dismissible={false}
      title={`Update Auralis to ${info.version}`}
      subtitle="Please update first so playback, lyrics and library fixes work reliably before you continue."
      footer={
        phase === 'ready' ? (
          <Button variant="primary" onClick={() => void install()} disabled={busy} icon={<Rocket size={16} />}>
            Install and restart
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={() => void startDownload()}
            disabled={busy}
            icon={<Rocket size={16} />}
          >
            {phase === 'downloading'
              ? 'Downloading…'
              : phase === 'installing'
                ? 'Installing…'
                : phase === 'error'
                  ? 'Try download again'
                  : 'Update now'}
          </Button>
        )
      }
    >
      <div className="form-stack">
        <p className="dialog-hint">
          Version {info.version} ({info.assetName}
          {info.assetSize ? `, ${formatBytes(info.assetSize)}` : ''}) will be downloaded and installed
          by Auralis. Your library, playlists and offline downloads stay untouched.
        </p>
        {phase === 'downloading' ? (
          <div className="download-progress" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        ) : null}
        {phase === 'downloading' ? <p className="dialog-hint">{Math.round(progress * 100)}% downloaded</p> : null}
        {phase === 'installing' ? <p className="dialog-hint">Installing the update and restarting Auralis…</p> : null}
        {error ? <p className="form-error">{error}</p> : null}
      </div>
    </Modal>
  );
}
