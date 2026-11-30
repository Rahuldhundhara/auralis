import { ArrowRight, Loader2, MailCheck, RefreshCw } from 'lucide-react';
import logoMark from '../assets/splash/a.png';
import { Button } from '../components/primitives';
import { useAuthStore } from '../stores/auth';

export function VerifyEmailPage() {
  const email = useAuthStore((state) => state.user?.email || '');
  const busy = useAuthStore((state) => state.busy);
  const verify = useAuthStore((state) => state.verifyEmail);
  const resend = useAuthStore((state) => state.resendVerification);
  const logout = useAuthStore((state) => state.logout);

  return (
    <div className="auth-page">
      <div className="auth-atmosphere" aria-hidden="true">
        <img src={logoMark} alt="" className="auth-watermark" draggable={false} />
        <span className="auth-orb auth-orb-a" />
        <span className="auth-orb auth-orb-b" />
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
              <MailCheck size={14} /> One quick step
            </span>
            <h1>
              Check your
              <br />
              <span>inbox.</span>
            </h1>
            <p>We sent a verification link to your email. Open it once to confirm the address is really yours.</p>
          </div>
          <p className="auth-footnote">Your playlists and library stay exactly where they are.</p>
        </section>

        <section className="auth-card" aria-labelledby="verify-title">
          <span className="auth-badge">
            <MailCheck size={14} /> Verify your email
          </span>
          <h2 id="verify-title">Almost there</h2>
          <p className="auth-card-copy">
            We sent a verification email to <strong>{email}</strong>. Click the link inside, then come back here.
          </p>
          <div className="auth-form">
            <Button
              variant="primary"
              size="lg"
              className="auth-submit"
              disabled={busy}
              onClick={() => void verify()}
              icon={busy ? <Loader2 size={18} className="spin" /> : <ArrowRight size={18} />}
            >
              I verified — continue
            </Button>
            <Button
              variant="outline"
              size="lg"
              disabled={busy}
              onClick={() => void resend()}
              icon={<RefreshCw size={17} />}
            >
              Resend verification email
            </Button>
          </div>
          <p className="auth-switch">
            Wrong account?{' '}
            <button type="button" onClick={() => void logout()}>
              Sign out
            </button>
          </p>
        </section>
      </div>
    </div>
  );
}
