import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Eye, EyeOff, KeyRound, Loader2, Mail, ShieldCheck, Sparkles, UserRound } from 'lucide-react';
import logoMark from '../assets/splash/a.png';
import { Button } from '../components/primitives';
import { useAuthStore } from '../stores/auth';

export function SignupPage() {
  const signUp = useAuthStore((state) => state.signUp);
  const setMode = useAuthStore((state) => state.setMode);
  const busy = useAuthStore((state) => state.busy);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    await signUp(name, email, password, confirm);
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
              <Sparkles size={14} /> Start your collection
            </span>
            <h1>
              Your music.
              <br />
              <span>Your space.</span>
            </h1>
            <p>
              Create a free account to sync the things that make Auralis yours. No payment details, no subscriptions.
            </p>
            <ul className="auth-features">
              <li>
                <span className="auth-feature-icon">
                  <UserRound size={16} />
                </span>
                <span>
                  <strong>Just the essentials</strong>
                  <span>Your name, email and account ID — nothing more.</span>
                </span>
              </li>
              <li>
                <span className="auth-feature-icon">
                  <ShieldCheck size={16} />
                </span>
                <span>
                  <strong>You stay in control</strong>
                  <span>Sign out any time from Settings. Your local library stays put.</span>
                </span>
              </li>
            </ul>
          </div>

          <p className="auth-footnote">Free forever on the Firebase Spark plan.</p>
        </section>

        <section className="auth-card" aria-labelledby="signup-title">
          <span className="auth-badge">
            <ShieldCheck size={14} /> Free account
          </span>
          <h2 id="signup-title">Create your account</h2>
          <p className="auth-card-copy">A few details and you are listening.</p>

          <form onSubmit={(event) => void submit(event)} className="auth-form">
            <label className="auth-field">
              <span>Your name</span>
              <span className="auth-input-wrap">
                <UserRound size={17} className="auth-input-icon" />
                <input
                  type="text"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="What should we call you?"
                  autoComplete="name"
                  autoFocus
                />
              </span>
            </label>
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
                  autoComplete="new-password"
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
            <label className="auth-field">
              <span>Confirm password</span>
              <span className="auth-input-wrap">
                <KeyRound size={17} className="auth-input-icon" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  placeholder="Repeat your password"
                  autoComplete="new-password"
                />
              </span>
            </label>

            <Button type="submit" variant="primary" size="lg" className="auth-submit" disabled={busy}>
              {busy ? <Loader2 size={18} className="spin" /> : <ArrowRight size={18} />}
              Create account
            </Button>
          </form>

          <p className="auth-switch">
            Already have an account?{' '}
            <button type="button" onClick={() => setMode('login')}>
              <ArrowLeft size={14} /> Sign in
            </button>
          </p>
        </section>
      </div>
    </div>
  );
}
