// "Get it in HD": shown to the owner under a finished draft. With a credit it
// unlocks straight away; otherwise it sells a pack through Razorpay, then
// unlocks. Shows nothing to anyone else (the share page is public).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Sparkles } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { buyPack } from '../../lib/razorpay';
import { inr, perVideo } from '../../lib/pricing';

export function UnlockHD({ jobId, onUnlocked }) {
  const { signedIn, user } = useAuth();
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!signedIn) return undefined;
    let alive = true;
    api(`/api/videos/${jobId}/unlock`)
      .then((d) => alive && setInfo(d))
      .catch(() => alive && setInfo(null));
    return () => {
      alive = false;
    };
  }, [jobId, signedIn]);

  if (!info?.canUnlock) return null;

  const unlock = async () => {
    await api(`/api/videos/${jobId}/unlock`, { method: 'POST' });
    onUnlocked?.();
  };

  const run = async (key, fn) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      if (e.message !== 'Payment cancelled.') setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="cx-card p-4 mt-4" style={{ borderColor: 'var(--cx-ember)' }}>
      <div className="flex items-center gap-2 font-semibold"><Sparkles size={16} color="var(--cx-ember)" /> Get it in HD, no watermark</div>
      <p className="mt-1 text-sm" style={{ color: 'var(--cx-muted)' }}>The same video in 1080p without the watermark, ready for your demo day, submission or LinkedIn post.</p>
      {info.credits > 0 ? (
        <button className="cx-btn cx-btn-primary w-full mt-3" disabled={Boolean(busy)} onClick={() => run('unlock', unlock)}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : null} Unlock HD · uses 1 of your {info.credits} credit{info.credits === 1 ? '' : 's'}
        </button>
      ) : info.paymentsEnabled ? (
        <div className="mt-3 space-y-2">
          {info.packs.map((p) => {
            const buy = () => run(p.id, async () => {
              await buyPack(p.id, { email: user?.email, name: user?.name });
              await unlock();
            });
            const spin = busy === p.id ? <Loader2 size={16} className="animate-spin" /> : null;
            return p.credits === 1 ? (
              <button key={p.id} className="cx-btn cx-btn-primary w-full" disabled={Boolean(busy)} onClick={buy}>
                {spin} Unlock this video · {inr(p.amount)}
              </button>
            ) : (
              <button
                key={p.id}
                className="w-full rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-white/5 disabled:opacity-60"
                style={{ border: '1px solid var(--cx-line-2)' }}
                disabled={Boolean(busy)}
                onClick={buy}
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-sm font-semibold">{spin}{p.name}</span>
                  <span className="block text-xs" style={{ color: 'var(--cx-dim)' }}>This video + {p.credits - 1} more · {perVideo(p)}</span>
                </span>
                <span className="cx-mono font-bold shrink-0">{inr(p.amount)}</span>
              </button>
            );
          })}
          <p className="text-xs" style={{ color: 'var(--cx-dim)' }}>Paid securely with Razorpay (UPI, cards, netbanking). A failed HD render never uses a credit. <Link to="/pricing" className="underline">Pricing and refunds</Link></p>
        </div>
      ) : (
        <p className="mt-2 text-sm" style={{ color: 'var(--cx-muted)' }}>HD unlocks open soon. <Link to="/#early-access" style={{ color: 'var(--cx-ember)' }} className="font-semibold">Join early access →</Link></p>
      )}
      {error ? <p className="mt-2 text-sm" style={{ color: 'var(--cx-amber)' }}>{error}</p> : null}
      <p className="mt-2 text-xs" style={{ color: 'var(--cx-dim)' }}>Drafts can be unlocked for {info.unlockDays} days.</p>
    </div>
  );
}
