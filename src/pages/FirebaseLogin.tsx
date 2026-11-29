import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  Phone,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import logoMark from '../assets/splash/a.png';
import { Button } from '../components/primitives';
import { isAndroidShell } from '../lib/platform';
import { useAuthStore } from '../stores/auth';

type Panel = 'password' | 'phone' | 'code' | 'forgot';

export function FirebaseLoginPage() {
  const signIn = useAuthStore((state) => state.signIn);
  const signInGoogle = useAuthStore((state) => state.signInGoogle);
  const sendOtp = useAuthStore((state) => state.sendOtp);
  const confirmOtp = useAuthStore((state) => state.confirmOtp);
  const resetPassword = useAuthStore((state) => state.resetPassword);
  const setMode = useAuthStore((state) => state.setMode);
  const busy = useAuthStore((state) => state.busy);
  const confirmationResult = useAuthStore((state) => state.confirmationResult);

  const [panel, setPanel] = useState<Panel>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (panel === 'password') await signIn(email, password);
    else if (panel === 'phone') {
      if (await sendOtp(phone)) setPanel('code');
    } else if (panel === 'code') await confirmOtp(code);
    else await resetPassword(email);
  };

  const switchPanel = (next: Panel) => {
    setPanel(next);
    setEmail('');
    setPassword('');
    setPhone('');
    setCode('');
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

          {panel === 'forgot' ? (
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
          ) : panel === 'phone' || panel === 'code' ? (
            <>
              <h2 id="auth-title">{panel === 'phone' ? 'Sign in with phone' : 'Enter the code'}</h2>
              <p className="auth-card-copy">
                {panel === 'phone'
                  ? 'We will text you a 6-digit verification code.'
                  : `We sent a code to ${phone}. It expires shortly.`}
              </p>
              <form onSubmit={(event) => void submit(event)} className="auth-form">
                <label className="auth-field">
                  <span>{panel === 'phone' ? 'Phone number' : 'Verification code'}</span>
                  <span className="auth-input-wrap">
                    <Phone size={17} className="auth-input-icon" />
                    <input
                      type={panel === 'phone' ? 'tel' : 'text'}
                      inputMode={panel === 'phone' ? 'tel' : 'numeric'}
                      value={panel === 'phone' ? phone : code}
                      onChange={(event) =>
                        panel === 'phone' ? setPhone(event.target.value) : setCode(event.target.value.replace(/\D/g, ''))
                      }
                      placeholder={panel === 'phone' ? '+919876543210' : '000000'}
                      autoComplete={panel === 'phone' ? 'tel' : 'one-time-code'}
                      autoFocus
                    />
                  </span>
                </label>
                <Button type="submit" variant="primary" size="lg" className="auth-submit" disabled={busy}>
                  {busy ? <Loader2 size={18} className="spin" /> : <ArrowRight size={18} />}
                  {panel === 'phone' ? 'Send code' : 'Verify & sign in'}
                </Button>
              </form>
              {panel === 'code' ? (
                <button type="button" className="auth-back" onClick={() => switchPanel('phone')}>
                  <ArrowLeft size={14} /> Use a different number
                </button>
              ) : null}
              <button type="button" className="auth-back" onClick={() => switchPanel('password')}>
                <ArrowLeft size={14} /> Back to email sign in
              </button>
            </>
          ) : (
            <>
              <h2 id="auth-title">Welcome back</h2>
              <p className="auth-card-copy">Sign in with your Auralis account to continue.</p>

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

              {isAndroidShell ? (
                <button type="button" className="auth-phone" onClick={() => switchPanel('phone')}>
                  <Phone size={15} /> Sign in with phone number
                </button>
              ) : null}

              <p className="auth-switch">
                New to Auralis?{' '}
                <button type="button" onClick={() => setMode('signup')}>
                  Create an account
                </button>
              </p>
            </>
          )}

          <div id="auralis-recaptcha" className="auth-recaptcha" aria-hidden="true" />
        </section>
      </div>
    </div>
  );
}
