import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  Sparkles,
  UserRoundPlus,
} from 'lucide-react';
import logoMark from '../assets/splash/a.png';
import { Button } from '../components/primitives';
import { useAuthStore } from '../stores/auth';

type Panel = 'choose' | 'password' | 'forgot';

/** The multi-coloured Google mark, inline so no icon pack is needed. */
function GoogleMark() {
  return (
    <svg className="auth-google-mark" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export function FirebaseLoginPage() {
  const signIn = useAuthStore((state) => state.signIn);
  const signInGoogle = useAuthStore((state) => state.signInGoogle);
  const resetPassword = useAuthStore((state) => state.resetPassword);
  const setMode = useAuthStore((state) => state.setMode);
  const busy = useAuthStore((state) => state.busy);

  const [panel, setPanel] = useState<Panel>('choose');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (panel === 'password') await signIn(email, password);
    else await resetPassword(email);
  };

  const switchPanel = (next: Panel) => {
    setPanel(next);
    setEmail('');
    setPassword('');
  };

  return (
    <div className="auth-page">
      <div className="auth-atmosphere" aria-hidden="true">
        <img src={logoMark} alt="" className="auth-watermark" draggable={false} />
        <span className="auth-orb auth-orb-a" />
        <span className="auth-orb auth-orb-b" />
        <span className="auth-rings" />
      </div>

      <div className="auth-stage">
        <section className="auth-story">
          <div className="auth-brand">
            <img src="./icon.png" alt="" className="auth-logo" draggable={false} />
            <div>
              <strong>Auralis</strong>
              <span>Music, without the noise</span>
            </div>
          </div>

          <div className="auth-copy">
            <span className="eyebrow">
              <Sparkles size={14} /> Your listening, your account
            </span>
            <h1>
              One account.
              <br />
              <span>All your music.</span>
            </h1>
            <p>
              Sign in to keep your library, playlists and preferences in one calm place. Your listening data stays
              yours.
            </p>
            <ul className="auth-features">
              <li>
                <span className="auth-feature-icon">
                  <ShieldCheck size={16} />
                </span>
                <span>
                  <strong>Private by design</strong>
                  <span>Only your name, email and account ID are stored in the cloud.</span>
                </span>
              </li>
              <li>
                <span className="auth-feature-icon">
                  <Sparkles size={16} />
                </span>
                <span>
                  <strong>Picks up where you left off</strong>
                  <span>Your session survives a restart, so you sign in only once.</span>
                </span>
              </li>
            </ul>
          </div>

          <p className="auth-footnote">Your downloads and local library always stay on this device.</p>
        </section>

        <section className="auth-card" aria-labelledby="auth-title">
          <span className="auth-badge">
            <ShieldCheck size={14} /> Secure sign-in with Firebase
          </span>

          {panel === 'choose' ? (
            <>
              <h2 id="auth-title">Welcome to Auralis</h2>
              <p className="auth-card-copy">Choose how you want to continue.</p>

              <div className="auth-choice">
                <button
                  type="button"
                  className="auth-choice-btn auth-choice-primary"
                  onClick={() => switchPanel('password')}
                >
                  <Mail size={21} />
                  <span>Log in</span>
                </button>

                <button
                  type="button"
                  className="auth-choice-btn auth-choice-outline"
                  onClick={() => setMode('signup')}
                  disabled={busy}
                >
                  <UserRoundPlus size={21} />
                  <span>Create account</span>
                </button>

                <button
                  type="button"
                  className="auth-choice-btn auth-choice-outline"
                  onClick={() => void signInGoogle()}
                  disabled={busy}
                >
                  <GoogleMark />
                  <span>Continue with Google</span>
                </button>
              </div>

              <p className="auth-choice-note">
                Your library, playlists and preferences stay in one calm place — synced to your account.
              </p>
            </>
          ) : panel === 'forgot' ? (
            <>
              <h2 id="auth-title">Reset password</h2>
              <p className="auth-card-copy">We will email you a link to choose a new password.</p>
              <form onSubmit={(event) => void submit(event)} className="auth-form">
                <label className="auth-field">
                  <span>Email address</span>
                  <span className="auth-input-wrap">
                    <Mail size={17} className="auth-input-icon" />
                    <input
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      autoFocus
                    />
                  </span>
                </label>
                <Button type="submit" variant="primary" size="lg" className="auth-submit" disabled={busy}>
                  {busy ? <Loader2 size={18} className="spin" /> : <ArrowRight size={18} />}
                  Send reset link
                </Button>
              </form>
              <button type="button" className="auth-back" onClick={() => switchPanel('password')}>
                <ArrowLeft size={14} /> Back to sign in
              </button>
            </>
          ) : (
            <>
              <h2 id="auth-title">Welcome back</h2>
              <p className="auth-card-copy">Sign in with your Auralis account to continue.</p>

              <button type="button" className="auth-back" onClick={() => switchPanel('choose')}>
                <ArrowLeft size={14} /> All sign-in options
              </button>

              <form onSubmit={(event) => void submit(event)} className="auth-form">
                <label className="auth-field">
                  <span>Email address</span>
                  <span className="auth-input-wrap">
                    <Mail size={17} className="auth-input-icon" />
                    <input
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      autoFocus
                    />
                  </span>
                </label>
                <label className="auth-field">
                  <span>Password</span>
                  <span className="auth-input-wrap">
                    <KeyRound size={17} className="auth-input-icon" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="At least 6 characters"
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      className="auth-eye"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword((current) => !current)}
                    >
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </span>
                </label>

                <button type="button" className="auth-forgot" onClick={() => switchPanel('forgot')}>
                  Forgot password?
                </button>

                <Button type="submit" variant="primary" size="lg" className="auth-submit" disabled={busy}>
                  {busy ? <Loader2 size={18} className="spin" /> : <ArrowRight size={18} />}
                  Sign in
                </Button>
              </form>

              <div className="auth-divider">
                <span>or continue with</span>
              </div>

              <Button
                variant="outline"
                size="lg"
                className="auth-google"
                icon={busy ? <Loader2 size={18} className="spin" /> : <span className="auth-google-g">G</span>}
                onClick={() => void signInGoogle()}
                disabled={busy}
              >
                Google
              </Button>

              <p className="auth-switch">
                New to Auralis?{' '}
                <button type="button" onClick={() => setMode('signup')}>
                  Create an account
                </button>
              </p>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
