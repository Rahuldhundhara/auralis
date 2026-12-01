import { useEffect } from 'react';
import { useAuthStore } from '../stores/auth';

/** Brief celebration after a successful login/sign-in, then the app appears. */
export function WelcomeOverlay() {
  const name = useAuthStore((state) => state.welcomeName);
  const photoUrl = useAuthStore((state) => state.user?.photoUrl);
  const clear = useAuthStore((state) => state.clearWelcome);

  useEffect(() => {
    if (!name) return;
    const timer = window.setTimeout(clear, 1900);
    return () => window.clearTimeout(timer);
  }, [name, clear]);

  if (!name) return null;
  return (
    <div className="welcome-overlay">
      <div className="welcome-inner">
        <img src={photoUrl || './icon.png'} alt="" draggable={false} className={`welcome-logo ${photoUrl ? 'is-photo' : ''}`} />
        <span className="welcome-eyebrow">WELCOME BACK</span>
        <h1>{name}</h1>
        <p>Your music is ready.</p>
        <div className="welcome-bar"><i /></div>
      </div>
    </div>
  );
}
