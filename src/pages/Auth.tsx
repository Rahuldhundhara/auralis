import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, Globe2, Loader2, Lock, Mail, Music2, Phone, UserRound } from 'lucide-react';
import { useAuthStore } from '../stores/auth';
import { toast } from '../stores/ui';
import { Artwork } from '../components/primitives';
import logo from '../assets/logo.png';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Mode = 'login' | 'signup';

export function AuthPage() {
  const { signIn, signUp, signInWithGoogle, sendPhoneCode, verifyPhoneCode, sendPasswordReset, configured } = useAuthStore();
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [phoneStep, setPhoneStep] = useState<'phone' | 'code'>('phone');
  const [busy, setBusy] = useState(false);
  const recaptchaRef = useRef<HTMLDivElement>(null);

  const run = async (action: () => Promise<void>, success: string) => {
    setBusy(true);
    try {
      await action();
      toast(success, 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitEmail = (event: React.FormEvent) => {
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
      void run(() => signUp(name, email, password), 'Account created. Welcome to Auralis!');
      return;
    }
    void run(() => signIn(email, password), 'Signed in successfully.');
  };

  const google = () => void run(signInWithGoogle, 'Signed in with Google.');
  const reset = () => {
    if (!EMAIL_RE.test(email.trim())) {
      toast('Enter a valid email address.', 'error');
      return;
    }
    void run(() => sendPasswordReset(email), 'Password reset email sent.');
  };

  const requestOtp = () => {
    if (!/^\+?[0-9]{8,15}$/.test(phone.trim())) {
      toast('Enter a valid phone number with country code.', 'error');
      return;
    }
    if (!recaptchaRef.current) return;
    void run(async () => {
      await sendPhoneCode(phone, recaptchaRef.current!);
      setPhoneStep('code');
    }, 'OTP sent.');
  };

  const confirmOtp = () => {
    if (!/^\d{6}$/.test(code.trim())) {
      toast('Enter the 6-digit OTP.', 'error');
      return;
    }
    void run(() => verifyPhoneCode(code), 'Signed in with phone.');
  };

  return (
    <div className="auth-screen">
      <div className="auth-glow" aria-hidden="true" />
      <div className="auth-card">
        <div className="auth-brand">
          <Artwork src={logo} alt="Auralis" className="auth-logo" />
          <div>
            <strong>Auralis</strong>
            <span>Music that knows you</span>
          </div>
        </div>

        {!configured ? (
          <div className="auth-notice">
            <strong>Firebase setup required</strong>
            <p>Add your Auralis Firebase web config to <code>.env</code>, then restart the app.</p>
          </div>
        ) : forgot ? (
          <div className="auth-body">
            <button type="button" className="auth-back" onClick={() => setForgot(false)}>
              <ArrowLeft size={15} /> Back to sign in
            </button>
            <h2>Reset password</h2>
            <p className="auth-sub">We'll send a reset link to your email.</p>
            <label className="auth-field">
              <Mail size={16} />
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
              />
            </label>
            <button type="button" className="auth-primary" onClick={reset} disabled={busy}>
              {busy ? <Loader2 size={17} className="spin" /> : <ArrowRight size={17} />} Send reset link
            </button>
          </div>
        ) : phoneStep === 'code' ? (
          <div className="auth-body">
            <button type="button" className="auth-back" onClick={() => setPhoneStep('phone')}>
              <ArrowLeft size={15} /> Change number
            </button>
            <h2>Enter OTP</h2>
            <p className="auth-sub">We sent a 6-digit code to {phone}.</p>
            <label className="auth-field">
              <Lock size={16} />
              <input value={code} onChange={(event) => setCode(event.target.value)} placeholder="123456" inputMode="numeric" maxLength={6} />
            </label>
            <button type="button" className="auth-primary" onClick={confirmOtp} disabled={busy}>
              {busy ? <Loader2 size={17} className="spin" /> : <ArrowRight size={17} />} Verify & sign in
            </button>
          </div>
        ) : (
          <div className="auth-body">
            <h2>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h2>
            <p className="auth-sub">
              {mode === 'login' ? 'Sign in to continue your music.' : 'Join Auralis and start listening.'}
            </p>

            <form onSubmit={submitEmail} className="auth-form" noValidate>
              {mode === 'signup' ? (
                <label className="auth-field">
                  <UserRound size={16} />
                  <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" />
                </label>
              ) : null}
              <label className="auth-field">
                <Mail size={16} />
                <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Email address" />
              </label>
              <label className="auth-field">
                <Lock size={16} />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Password"
                />
                <button type="button" className="auth-eye" onClick={() => setShowPassword((value) => !value)} aria-label="Toggle password">
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </label>
              {mode === 'signup' ? (
                <label className="auth-field">
                  <Lock size={16} />
                  <input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} placeholder="Confirm password" />
                </label>
              ) : null}

              {mode === 'login' ? (
                <button type="button" className="auth-link" onClick={() => setForgot(true)}>Forgot password?</button>
              ) : null}

              <button type="submit" className="auth-primary" disabled={busy}>
                {busy ? <Loader2 size={17} className="spin" /> : <Music2 size={17} />}
                {mode === 'login' ? 'Sign in' : 'Create account'}
              </button>
            </form>

            <div className="auth-divider"><span>or continue with</span></div>

            <button type="button" className="auth-social" onClick={google} disabled={busy}>
              <Globe2 size={18} /> Google
            </button>

            <div className="auth-phone">
              <label className="auth-field">
                <Phone size={16} />
                <input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+919876543210" inputMode="tel" />
              </label>
              <button type="button" className="auth-secondary" onClick={requestOtp} disabled={busy}>Send OTP</button>
              <div ref={recaptchaRef} className="auth-recaptcha" />
            </div>

            <p className="auth-switch">
              {mode === 'login' ? "Don't have an account?" : 'Already have an account?'}{' '}
              <button type="button" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
                {mode === 'login' ? 'Sign up' : 'Sign in'}
              </button>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
