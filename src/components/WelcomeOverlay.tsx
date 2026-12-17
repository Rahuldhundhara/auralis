import { useEffect, useState, type CSSProperties } from 'react';
import { useAuthStore } from '../stores/auth';
import { useUiStore } from '../stores/ui';
import logo from '../assets/logo.png';

const BURST_NOTES = ['♪', '♫', '♬', '♩', '♪', '♫', '♬', '♩', '♪', '♫', '♬', '♩', '♪', '♫', '♬', '♩', '♪', '♫'];

function crispAvatar(url: string): string {
  if (!url) return '';
  // Google serves profile photos at a requested size. The default thumbnail is
  // tiny and looks muddy/black on the large welcome mark; request a crisp one.
  if (/googleusercontent\.com/i.test(url)) {
    return url
      .replace(/=s\d+(-c)?(?:-[a-z0-9-]+)*$/i, '=s512-c')
      .replace(/=w\d+-h\d+(-[a-z0-9-]+)*$/i, '=s512-c');
  }
  return url;
}

/** Brief celebration after successful auth/onboarding. */
export function WelcomeOverlay() {
  const welcome = useUiStore((state) => state.welcome);
  const clear = useUiStore((state) => state.clearWelcome);
  const photoUrl = useAuthStore((state) => state.profile?.photoURL) || '';
  const [photoFailed, setPhotoFailed] = useState(false);

  useEffect(() => {
    setPhotoFailed(false);
  }, [photoUrl, welcome?.kind]);

  useEffect(() => {
    if (!welcome) return;
    const duration = welcome.kind === 'new-user' ? 3000 : 1900;
    const timer = window.setTimeout(clear, duration);
    return () => window.clearTimeout(timer);
  }, [welcome, clear]);

  if (!welcome) return null;
  const isNew = welcome.kind === 'new-user';
  const avatar = !isNew && !photoFailed ? crispAvatar(photoUrl) : '';

  return (
    <div
      className={`welcome-overlay ${isNew ? 'is-new-user' : 'is-returning'}`}
      role="status"
      aria-live="polite"
      aria-label={
        isNew
          ? `Welcome, ${welcome.name}! Your new journey begins with Auralis. Happy Listening!`
          : `Welcome back, ${welcome.name}. Your music is ready.`
      }
      data-welcome-kind={welcome.kind}
      onClick={clear}
    >
      {isNew ? (
        <div className="welcome-burst" aria-hidden="true">
          <span className="welcome-halo" />
          <span className="welcome-ring welcome-ring-one" />
          <span className="welcome-ring welcome-ring-two" />
          <span className="welcome-ring welcome-ring-three" />
          <span className="welcome-rays" />
          <div className="welcome-notes">
            {BURST_NOTES.map((note, index) => (
              <span
                key={index}
                style={
                  {
                    '--angle': `${(360 / BURST_NOTES.length) * index + (index % 2 ? 8 : -6)}deg`,
                    '--distance': `${112 + (index % 4) * 24}px`,
                    '--delay': `${120 + (index % 5) * 75}ms`,
                    '--size': `${12 + (index % 3) * 4}px`,
                  } as CSSProperties
                }
              >
                {note}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div className="welcome-inner">
        <div className="welcome-mark">
          {!isNew ? <span className="welcome-mark-ring" aria-hidden="true" /> : null}
          <img
            src={avatar || logo}
            alt=""
            draggable={false}
            loading="eager"
            decoding="sync"
            fetchPriority="high"
            referrerPolicy="no-referrer"
            onError={() => setPhotoFailed(true)}
            className={`welcome-logo ${avatar ? 'is-photo' : ''}`}
          />
        </div>
        {isNew ? (
          <>
            <span className="welcome-eyebrow">A NEW FREQUENCY</span>
            <h1>Welcome, {welcome.name}!</h1>
            <p>Your new journey begins with Auralis.</p>
            <span className="welcome-signature">Happy Listening!</span>
          </>
        ) : (
          <>
            <span className="welcome-eyebrow">WELCOME BACK</span>
            <h1>{welcome.name}</h1>
            <p>Your music is ready.</p>
          </>
        )}
        <div className="welcome-bar">
          <i />
        </div>
      </div>
    </div>
  );
}
