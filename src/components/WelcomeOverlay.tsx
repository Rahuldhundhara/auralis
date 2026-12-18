import { useEffect, type CSSProperties } from 'react';
import { useAuthStore } from '../stores/auth';
import { useBrandIcon } from '../lib/holiday';

/** Brief celebration after a successful login/sign-in, then the app appears. */
export function WelcomeOverlay() {
  const brandIcon = useBrandIcon();
  const name = useAuthStore((state) => state.welcomeName);
  const kind = useAuthStore((state) => state.welcomeKind);
  const photoUrl = useAuthStore((state) => state.user?.photoUrl);
  const clear = useAuthStore((state) => state.clearWelcome);
  const isNew = kind === 'new';

  useEffect(() => {
    if (!name) return;
    const timer = window.setTimeout(clear, isNew ? 3400 : 1900);
    return () => window.clearTimeout(timer);
  }, [name, isNew, clear]);

  if (!name) return null;

  if (isNew) {
    return (
      <div className="welcome-overlay is-new" role="status" aria-live="polite">
        <div className="welcome-inner">
          <div className="welcome-logo-wrap">
            <div className="welcome-blast" aria-hidden="true">
              <span className="welcome-blast-ring" />
              <span className="welcome-blast-ring is-2" />
              {Array.from({ length: 12 }).map((_, index) => (
                <span
                  key={index}
                  className="welcome-spark"
                  style={{ '--i': index, '--dist': `${96 + (index % 3) * 20}px` } as CSSProperties}
                />
              ))}
            </div>
            <img
              src={photoUrl || brandIcon}
              alt=""
              draggable={false}
              className={`welcome-logo ${photoUrl ? 'is-photo' : ''}`}
            />
          </div>
          <span className="welcome-eyebrow">WELCOME TO AURALIS</span>
          <h1>Welcome {name},</h1>
          <p>
            your new journey begins with Auralis. <span className="welcome-blast-tail">Happy listening!</span>
          </p>
          <div className="welcome-bar"><i /></div>
        </div>
      </div>
    );
  }

  return (
    <div className="welcome-overlay">
      <div className="welcome-inner">
        <img src={photoUrl || brandIcon} alt="" draggable={false} className={`welcome-logo ${photoUrl ? 'is-photo' : ''}`} />
        <span className="welcome-eyebrow">WELCOME BACK</span>
        <h1>{name}</h1>
        <p>Your music is ready.</p>
        <div className="welcome-bar"><i /></div>
      </div>
    </div>
  );
}
