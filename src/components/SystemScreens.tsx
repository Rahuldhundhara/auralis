import { AlertTriangle, ArrowUpCircle, RefreshCw } from 'lucide-react';
import { Button } from './primitives';
import logo from '../assets/logo.png';

interface Props {
  title: string;
  message: string;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ReactNode;
}

function SystemScreen({ title, message, detail, actionLabel, onAction, icon }: Props) {
  return (
    <div className="system-screen">
      <div className="system-screen-card">
        <img src={logo} alt="Auralis" className="system-screen-logo" />
        <span className="system-screen-icon">{icon || <AlertTriangle size={28} />}</span>
        <h1>{title}</h1>
        <p>{message}</p>
        {detail ? <small>{detail}</small> : null}
        {actionLabel && onAction ? (
          <Button variant="primary" icon={<RefreshCw size={16} />} onClick={onAction}>
            {actionLabel}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function MaintenanceScreen({ message }: { message?: string }) {
  return (
    <SystemScreen
      title="Auralis is taking a short break"
      message={message || 'We are making the music better. Please come back in a few minutes.'}
      detail="No action needed — your library and downloads are safe."
    />
  );
}

export function ForceUpdateScreen({ message, onUpdate }: { message?: string; onUpdate?: () => void }) {
  return (
    <SystemScreen
      title="Update required"
      message={message || 'A newer version of Auralis is available.'}
      detail="Please update to continue listening."
      actionLabel="Check for update"
      onAction={onUpdate}
      icon={<ArrowUpCircle size={30} />}
    />
  );
}
