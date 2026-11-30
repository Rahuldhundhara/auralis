import { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Lock, Mail, Sparkles, UserRound } from 'lucide-react';
import { useAuthStore } from '../stores/auth';
import { toast } from '../stores/ui';
import { Button } from './primitives';

type Mode = 'login' | 'signup' | 'forgot';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthPage() {
  const login = useAuthStore((state) => state.login);
  const signup = useAuthStore((state) => state.signup);
  const google = useAuthStore((state) => state.google);
  const reset = useAuthStore((state) => state.reset);
  const [mode, setMode] = useState<Mode>('login');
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
          <img src="./icon.png" alt="" draggable={false} />
          <div>
            <strong>AURALIS</strong>
            <span>MADE FOR SUNDAY</span>
          </div>
        </div>

        <div className="auth-heading">
          {mode !== 'login' ? (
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
                <span className="auth-google-mark">G</span> Continue with Google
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

        <p className="auth-footnote"><Sparkles size={13} /> Your library stays on this device. Your account keeps it yours.</p>
      </div>
    </div>
  );
}
