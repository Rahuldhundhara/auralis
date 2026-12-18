import { useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Lock, Mail, RefreshCw, UserRound } from 'lucide-react';
import { useAuthStore } from '../stores/auth';
import { toast } from '../stores/ui';
import { Button } from './primitives';
import { useBrandIcon } from '../lib/holiday';

type Mode = 'login' | 'signup' | 'forgot';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Official four-colour Google mark. */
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

export function AuthPage({ initialMode = 'login', onBack }: { initialMode?: Mode; onBack?: () => void }) {
  const brandIcon = useBrandIcon();
  const login = useAuthStore((state) => state.login);
  const signup = useAuthStore((state) => state.signup);
  const google = useAuthStore((state) => state.google);
  const reset = useAuthStore((state) => state.reset);
  const status = useAuthStore((state) => state.status);
  const user = useAuthStore((state) => state.user);
  const resend = useAuthStore((state) => state.resend);
  const checkVerification = useAuthStore((state) => state.checkVerification);
  const logout = useAuthStore((state) => state.logout);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);

  const validate = (): boolean => {
    if (mode === 'signup' && name.trim().length < 2) {
      toast('Please enter your name.', 'error');
      return false;
    }
    if (!EMAIL_PATTERN.test(email.trim())) {
      toast('Enter a valid email address.', 'error');
      return false;
    }
    if (mode !== 'forgot' && password.length < 6) {
      toast('Password must be at least 6 characters.', 'error');
      return false;
    }
    if (mode === 'signup' && password !== confirm) {
      toast('Passwords do not match.', 'error');
      return false;
    }
    return true;
  };

  const submit = async () => {
    if (!validate() || busy) return;
    setBusy(true);
    try {
      if (mode === 'login') await login(email, password);
      else if (mode === 'signup') await signup(name, email, password);
      else {
        await reset(email);
        setMode('login');
      }
    } catch {
      // The store already showed a toast.
    } finally {
      setBusy(false);
    }
  };

  const googleSignIn = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await google();
    } catch {
      // The store already showed a toast.
    } finally {
      setBusy(false);
    }
  };

  if (status === 'unverified') {
    return (
      <div className="auth-page">
        <div className="auth-glow" aria-hidden="true" />
        <div className="auth-card">
          <div className="auth-brand">
            <img src={brandIcon} alt="" draggable={false} />
            <div>
              <strong>AURALIS</strong>
              <span>MADE FOR SUNDAY</span>
            </div>
          </div>
          <div className="auth-heading">
            <h1>Check your email</h1>
            <p>
              We sent a verification link to <strong>{user?.email}</strong>. Open it, then continue.
            </p>
          </div>
          <div className="auth-form">
            <div className="auth-verify-icon"><CheckCircle2 size={26} /></div>
            <Button variant="primary" className="auth-submit" onClick={() => void checkVerification()}>
              I verified my email — continue
            </Button>
            <Button variant="outline" className="auth-google" icon={<RefreshCw size={16} />} onClick={() => void resend()}>
              Resend verification email
            </Button>
            <div className="auth-links">
              <button type="button" onClick={() => void logout()}>Use a different account</button>
            </div>
          </div>
          <p className="auth-footnote">Email verification keeps fake accounts out of your library.</p>
        </div>
      </div>
    );
  }

  const titles: Record<Mode, { title: string; subtitle: string; action: string }> = {
    login: { title: 'Welcome back', subtitle: 'Sign in to your Auralis account.', action: 'Sign in' },
    signup: { title: 'Create your account', subtitle: 'Your music library, synced to you.', action: 'Create account' },
    forgot: { title: 'Reset password', subtitle: 'We will email you a reset link.', action: 'Send link' },
  };
  const copy = titles[mode];

  return (
    <div className="auth-page">
      <div className="auth-glow" aria-hidden="true" />
      <div className="auth-card">
        <div className="auth-brand">
          <img src={brandIcon} alt="" draggable={false} />
          <div>
            <strong>AURALIS</strong>
            <span>MADE FOR SUNDAY</span>
          </div>
        </div>

        <div className="auth-heading">
          {onBack ? (
            <button type="button" className="auth-back" onClick={onBack} aria-label="Back">
              <ArrowLeft size={16} />
            </button>
          ) : null}
          {mode !== 'login' && !onBack ? (
            <button type="button" className="auth-back" onClick={() => setMode('login')} aria-label="Back to sign in">
              <ArrowLeft size={16} />
            </button>
          ) : null}
          <h1>{copy.title}</h1>
          <p>{copy.subtitle}</p>
        </div>

        <div className="auth-form">
          {mode === 'signup' ? (
            <label className="auth-field">
              <span>Name</span>
              <span className="auth-input-wrap">
                <UserRound size={16} />
                <input value={name} maxLength={60} autoComplete="name" placeholder="Your name" onChange={(e) => setName(e.target.value)} />
              </span>
            </label>
          ) : null}

          <label className="auth-field">
            <span>Email</span>
            <span className="auth-input-wrap">
              <Mail size={16} />
              <input
                type="email"
                value={email}
                autoComplete="email"
                placeholder="you@example.com"
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
              />
            </span>
          </label>

          {mode !== 'forgot' ? (
            <label className="auth-field">
              <span>Password</span>
              <span className="auth-input-wrap">
                <Lock size={16} />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  placeholder="At least 6 characters"
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void submit()}
                />
                <button type="button" className="auth-eye" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </label>
          ) : null}

          {mode === 'signup' ? (
            <label className="auth-field">
              <span>Confirm password</span>
              <span className="auth-input-wrap">
                <Lock size={16} />
                <input type={showPassword ? 'text' : 'password'} value={confirm} autoComplete="new-password" placeholder="Repeat your password" onChange={(e) => setConfirm(e.target.value)} />
              </span>
            </label>
          ) : null}

          <Button variant="primary" className="auth-submit" disabled={busy} onClick={() => void submit()}>
            {busy ? 'Please wait…' : copy.action}
          </Button>

          {mode !== 'forgot' ? (
            <>
              <div className="auth-divider"><span>or</span></div>
              <Button variant="outline" className="auth-google" disabled={busy} onClick={() => void googleSignIn()}>
                <GoogleMark /> Continue with Google
              </Button>
            </>
          ) : null}

          <div className="auth-links">
            {mode === 'login' ? (
              <>
                <button type="button" onClick={() => setMode('forgot')}>Forgot password?</button>
                <button type="button" onClick={() => setMode('signup')}>Create account</button>
              </>
            ) : mode === 'signup' ? (
              <button type="button" onClick={() => setMode('login')}>Already have an account? Sign in</button>
            ) : (
              <button type="button" onClick={() => setMode('login')}>Back to sign in</button>
            )}
          </div>
        </div>

        <p className="auth-footnote">Your library stays on this device. Your account keeps it yours.</p>
      </div>
    </div>
  );
}
