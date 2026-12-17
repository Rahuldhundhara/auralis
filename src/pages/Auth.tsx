import { memo, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, Loader2, Lock, Mail, UserRound } from 'lucide-react';
import { useAuthStore } from '../stores/auth';
import { toast } from '../stores/ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Mode = 'login' | 'signup';

function GoogleMark() {
  return (
    <svg className="auth-google-icon" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.3 6.1 29.4 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.3-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.3 6.1 29.4 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 10-2 13.6-5.2l-6.3-5.3C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4 5.5l6.3 5.3C41.2 35.4 44 30.1 44 24c0-1.3-.1-2.3-.4-3.5z" />
    </svg>
  );
}

const seeded = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const DUST_PARTICLES = Array.from({ length: 24 }, (_, i) => ({
  left: seeded(i + 1) * 100,
  top: 12 + seeded(i + 101) * 82,
  size: 1 + seeded(i + 201) * 1.6,
  duration: 14 + seeded(i + 301) * 16,
  delay: -seeded(i + 401) * 24,
}));

const AuthScene = memo(function AuthScene() {
  const particles = useMemo(() => DUST_PARTICLES, []);
  return (
    <>
      <div className="auth-ambient" aria-hidden="true">
        <span className="auth-aurora auth-aurora-one" />
        <span className="auth-aurora auth-aurora-two" />
        <span className="auth-aurora auth-aurora-three" />
        <span className="auth-fog auth-fog-one" />
        <span className="auth-fog auth-fog-two" />
        <span className="auth-fog auth-fog-three" />
        <span className="auth-shooting-star auth-star-one" />
        <span className="auth-shooting-star auth-star-two" />
        <span className="auth-shooting-star auth-star-three" />
        <span className="auth-shooting-star auth-star-four" />
        <div className="auth-dust">
          {particles.map((particle, index) => (
            <span
              key={index}
              style={{
                left: `${particle.left}%`,
                top: `${particle.top}%`,
                '--size': `${particle.size}px`,
                '--duration': `${particle.duration}s`,
                '--delay': `${particle.delay}s`,
              } as CSSProperties}
            />
          ))}
        </div>
        <span className="auth-grain" />
      </div>

      <div className="auth-stage" aria-hidden="true">
        <div className="auth-mark">
          <span className="auth-logo-layer auth-logo-halo" />
          <span className="auth-logo-layer auth-logo-fill" />
          <span className="auth-logo-layer auth-logo-play" />
          <span className="auth-logo-layer auth-logo-shine" />
          <span className="auth-logo-layer auth-logo-outline" />
        </div>
      </div>
    </>
  );
});

export function AuthPage() {
  const { signIn, signUp, signInWithGoogle, sendPasswordReset, configured, error } = useAuthStore();
  const pendingGoogleLinkEmail = useAuthStore((state) => state.pendingGoogleLinkEmail);
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [forgot, setForgot] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!pendingGoogleLinkEmail) return;
    setMode('login');
    setForgot(false);
    setEmail((current) => current || pendingGoogleLinkEmail);
  }, [pendingGoogleLinkEmail]);

  const run = async (action: () => Promise<void>, success: string) => {
    setBusy(true);
    try {
      await action();
      toast(success, 'success');
    } catch (error) {
      const text = (error as Error).message;
      // Signup with an existing address should move the user straight to the
      // login form with their email intact instead of leaving them stuck.
      if (/already exists/i.test(text)) {
        setMode('login');
        setPassword('');
        setConfirm('');
      }
      toast(text, 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitEmail = (event: FormEvent) => {
    event.preventDefault();
    if (!EMAIL_RE.test(email.trim())) {
      toast('Enter a valid email address.', 'error');
      return;
    }
    if (password.length < 6) {
      toast('Password must be at least 6 characters.', 'error');
      return;
    }
    if (mode === 'signup') {
      if (!name.trim()) {
        toast('Enter your name.', 'error');
        return;
      }
      if (password !== confirm) {
        toast('Passwords do not match.', 'error');
        return;
      }
      void run(() => signUp(name, email, password, remember), 'Account created. Welcome to Auralis!');
      return;
    }
    void run(() => signIn(email, password, remember), 'Signed in successfully.');
  };

  const google = () => void run(() => signInWithGoogle(remember), 'Redirecting to Google…');
  const reset = () => {
    if (!EMAIL_RE.test(email.trim())) {
      toast('Enter a valid email address.', 'error');
      return;
    }
    void run(() => sendPasswordReset(email), 'Password reset email sent.');
  };

  const resetMode = configured && forgot;
  const isLogin = configured && !forgot && mode === 'login';
  const headline = !configured || isLogin
    ? <>Welcome to <span>Auralis</span></>
    : resetMode
      ? <>Reset your <span>password</span></>
      : <>Create your <span>account</span></>;
  const subtitle = !configured || isLogin
    ? 'Pass the vibe check! Sign\u00a0in for your favorite tracks.'
    : resetMode
      ? "We'll send a reset link to your email."
      : 'Create your listening space in seconds.';

  return (
    <div className="auth-screen">
      <AuthScene />

      <main className="auth-card" aria-labelledby="auth-title">
        <header className="auth-head">
          {forgot ? (
            <button type="button" className="auth-back" onClick={() => setForgot(false)}>
              <ArrowLeft size={15} strokeWidth={2} /> Back to sign in
            </button>
          ) : null}
          <h1 id="auth-title">{headline}</h1>
          <p className="auth-sub">{subtitle}</p>
        </header>

        {!configured ? (
          <div className="auth-notice" role="status">
            <strong>Firebase setup required</strong>
            <p>Add your Auralis Firebase web config to <code>.env</code>, then restart the app.</p>
          </div>
        ) : forgot ? (
          <form
            className="auth-form"
            onSubmit={(event) => {
              event.preventDefault();
              reset();
            }}
            noValidate
          >
            <label className="auth-field">
              <span className="auth-field-icon" aria-hidden="true"><Mail size={17} strokeWidth={1.8} /></span>
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="Email address"
                autoComplete="email"
                spellCheck={false}
              />
            </label>
            <button type="submit" className={`auth-primary${busy ? ' is-busy' : ''}`} disabled={busy}>
              <span>Send reset link</span>
              {busy ? <Loader2 className="spin" size={17} /> : <ArrowRight size={17} strokeWidth={2.2} />}
            </button>
          </form>
        ) : (
          <>
            {error ? (
              <p className="auth-error" role="alert">
                {error}
              </p>
            ) : null}
            <form onSubmit={submitEmail} className="auth-form" noValidate>
              {mode === 'signup' ? (
                <label className="auth-field">
                  <span className="auth-field-icon" aria-hidden="true"><UserRound size={17} strokeWidth={1.8} /></span>
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Your name"
                    autoComplete="name"
                  />
                </label>
              ) : null}

              <label className="auth-field">
                <span className="auth-field-icon" aria-hidden="true"><Mail size={17} strokeWidth={1.8} /></span>
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="Email address"
                  autoComplete="email"
                  spellCheck={false}
                />
              </label>

              <label className="auth-field">
                <span className="auth-field-icon" aria-hidden="true"><Lock size={17} strokeWidth={1.8} /></span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                />
                <button
                  type="button"
                  className="auth-eye"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={17} strokeWidth={1.8} /> : <Eye size={17} strokeWidth={1.8} />}
                </button>
              </label>

              {mode === 'signup' ? (
                <label className="auth-field">
                  <span className="auth-field-icon" aria-hidden="true"><Lock size={17} strokeWidth={1.8} /></span>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    placeholder="Confirm password"
                    autoComplete="new-password"
                  />
                </label>
              ) : null}

              {mode === 'login' ? (
                <div className="auth-form-row">
                  <label className="auth-remember">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(event) => setRemember(event.target.checked)}
                    />
                    <span className="auth-check" aria-hidden="true">
                      <Check size={10} strokeWidth={2.4} />
                    </span>
                    Remember me
                  </label>
                  <button type="button" className="auth-link" onClick={() => setForgot(true)}>
                    Forgot password?
                  </button>
                </div>
              ) : null}

              <button type="submit" className={`auth-primary${busy ? ' is-busy' : ''}`} disabled={busy}>
                <span>{mode === 'login' ? 'Log in' : 'Create account'}</span>
                {busy ? <Loader2 className="spin" size={17} /> : <ArrowRight size={17} strokeWidth={2.2} />}
              </button>
            </form>

            <div className="auth-divider"><span>or continue with</span></div>

            <button type="button" className="auth-social" onClick={google} disabled={busy}>
              <GoogleMark />
              <span>Continue with Google</span>
            </button>

            <p className="auth-switch">
              {mode === 'login' ? 'New here?' : 'Already have an account?'}{' '}
              <button
                type="button"
                className="auth-link"
                onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
              >
                {mode === 'login' ? 'Create an account' : 'Sign in'}
              </button>
            </p>
          </>
        )}
      </main>

      <p className="auth-page-note">Local library &amp; offline tracks stay on this machine.</p>
    </div>
  );
}
