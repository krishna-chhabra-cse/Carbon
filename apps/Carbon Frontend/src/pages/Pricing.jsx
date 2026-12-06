// Pricing and refunds. Prices come from src/lib/pricing.js (kept in step with
// the backend's packs by a backend test).
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { SiteShell } from '../components/site/SiteShell';
import { PACKS, inr, perVideo, videosLabel } from '../lib/pricing';

const CONTACT = 'krishcarbon7@gmail.com';

const tiers = [
  { id: 'free', name: 'Free draft', price: '₹0', note: '2 a day', points: ['Full 15 or 30 s video', '720p with a small watermark', 'Pitch deck (.pptx)', 'Every style, including Live Demo'] },
  ...PACKS.map((p) => ({
    id: p.id,
    name: p.name,
    price: inr(p.amount),
    note: perVideo(p) || 'one video',
    points: [videosLabel(p.credits), '1080p, no watermark', 'Unlock any draft you made in the last 7 days', p.credits > 1 ? '10 drafts a day' : 'Same video, re-rendered in HD'],
    best: p.credits === 3,
  })),
];

export default function Pricing() {
  return (
    <SiteShell title="Pricing">
      <section className="cx-wrap pt-14 md:pt-20 pb-20">
        <div className="cx-label mb-3">Pricing</div>
        <h1 className="cx-h1 text-4xl md:text-6xl max-w-3xl">Make it free. Pay only for the one you post.</h1>
        <p className="mt-4 max-w-2xl" style={{ color: 'var(--cx-muted)' }}>
          Every video starts as a free draft. Like it? Unlock that same video in HD with no watermark, ready for your hackathon demo, lab submission or LinkedIn post. No subscription.
        </p>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-10">
          {tiers.map((t) => (
            <div key={t.id} className="cx-card p-5 flex flex-col" style={t.best ? { borderColor: 'var(--cx-ember)' } : undefined}>
              <div className="flex items-center justify-between">
                <div className="font-semibold">{t.name}</div>
                {t.best ? <span className="cx-mono text-[11px] px-2 py-0.5 rounded" style={{ background: 'var(--cx-ember)', color: '#000' }}>POPULAR</span> : null}
              </div>
              <div className="mt-3 text-4xl font-extrabold tracking-tight">{t.price}</div>
              <div className="cx-mono text-xs mt-1" style={{ color: 'var(--cx-dim)' }}>{t.note}</div>
              <ul className="mt-4 space-y-2 text-sm flex-1" style={{ color: 'var(--cx-muted)' }}>
                {t.points.map((p) => (
                  <li key={p} className="flex gap-2"><Check size={16} color="var(--cx-green)" className="shrink-0 mt-0.5" /> {p}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-6">
          <Link to="/create" className="cx-btn cx-btn-primary">Make a free draft</Link>
        </div>

        <div className="max-w-3xl mt-16 space-y-4 leading-relaxed" style={{ color: 'var(--cx-muted)' }}>
          <h2 className="text-2xl font-semibold" style={{ color: 'var(--cx-text)' }}>How paying works</h2>
          <p>Open a draft you made and choose <em>Get it in HD</em>. You pay once with Razorpay (UPI, cards or netbanking) and Carbon re-renders that video in 1080p without the watermark, usually in a few minutes. Packs give you credits; each credit unlocks one draft. Credits don't expire.</p>
          <h2 className="text-2xl font-semibold pt-4" style={{ color: 'var(--cx-text)' }}>Refunds and cancellations</h2>
          <ul className="list-disc pl-6 space-y-2">
            <li>If the HD version fails to render, the credit is returned automatically.</li>
            <li>Unused credits can be refunded in full within 7 days of purchase. Email <a className="underline" href={`mailto:${CONTACT}`}>{CONTACT}</a> from the address you signed in with.</li>
            <li>If an HD video has a problem Carbon caused (wrong text, broken frames), tell us and we'll redo it or refund that credit.</li>
            <li>There is no subscription, so there is nothing to cancel. Refunds go back to the original payment method in 5–7 working days.</li>
          </ul>
          <p className="text-sm">Prices are in Indian rupees and include all charges shown at checkout. See also our <Link to="/terms" className="underline">terms</Link> and <Link to="/privacy" className="underline">privacy policy</Link>.</p>
        </div>
      </section>
    </SiteShell>
  );
}
