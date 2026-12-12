import { Rocket } from 'lucide-react';
import { useUpdateStore } from '../stores/update';
import { Button, Modal } from './primitives';
import { formatBytes } from '../lib/format';

export function UpdateGate() {
  const info = useUpdateStore((state) => state.info);
  const gateOpen = useUpdateStore((state) => state.gateOpen);
  const mandatory = useUpdateStore((state) => state.mandatory);
  const phase = useUpdateStore((state) => state.phase);
  const progress = useUpdateStore((state) => state.progress);
  const error = useUpdateStore((state) => state.error);
  const closeGate = useUpdateStore((state) => state.closeGate);
  const skip = useUpdateStore((state) => state.skip);
  const startDownload = useUpdateStore((state) => state.startDownload);
  const install = useUpdateStore((state) => state.install);

  if (!info || !gateOpen) return null;

  const busy = phase === 'downloading' || phase === 'installing';

  return (
    <Modal
      open
      onClose={closeGate}
      title={mandatory ? 'Update required' : `Auralis ${info.version} is ready`}
      subtitle={
        mandatory
          ? 'This version is past its grace period. Update now to keep using Auralis.'
          : 'You can skip this for today — Auralis will remind you again tomorrow.'
      }
      footer={
        <>
          {!mandatory && phase !== 'downloading' ? (
            <Button variant="ghost" onClick={skip} disabled={busy}>
              Remind me later
            </Button>
          ) : null}
          {phase === 'ready' ? (
            <Button variant="primary" onClick={() => void install()} icon={<Rocket size={16} />}>
              Install and restart
            </Button>
          ) : (
            <Button
              variant="primary"
              onClick={() => void startDownload()}
              disabled={busy}
              icon={<Rocket size={16} />}
            >
              {phase === 'downloading' ? 'Downloading…' : phase === 'error' ? 'Try download again' : 'Update now'}
            </Button>
          )}
        </>
      }
    >
      <div className="form-stack">
        <p className="dialog-hint">
          Version {info.version} ({info.assetName}
          {info.assetSize ? `, ${formatBytes(info.assetSize)}` : ''}) will be downloaded and installed
          inside Auralis. Your library and downloads stay untouched.
        </p>
        {phase === 'downloading' ? (
          <div className="download-progress" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        ) : null}
        {phase === 'downloading' ? <p className="dialog-hint">{Math.round(progress * 100)}% downloaded</p> : null}
        {error ? <p className="form-error">{error}</p> : null}
        {mandatory && phase !== 'downloading' ? (
          <p className="dialog-hint">Skipping is no longer available for this version.</p>
        ) : null}
      </div>
    </Modal>
  );
}
