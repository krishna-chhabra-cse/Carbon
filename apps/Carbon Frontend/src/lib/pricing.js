// Prices shown on the site. The backend (lib/plans.js PACKS) is what actually
// charges; a backend test checks these match it.
export const PACKS = [
  { id: 'single', name: 'One HD video', amount: 9900, credits: 1 },
  { id: 'three', name: 'Pack of 3', amount: 24900, credits: 3 },
  { id: 'ten', name: 'Pack of 10', amount: 59900, credits: 10 },
];

// 9900 paise → "₹99"
export const inr = (paise) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

// "₹83 each" for packs, nothing for a single video.
export const perVideo = (pack) => (pack.credits > 1 ? `${inr(Math.round(pack.amount / pack.credits / 100) * 100)} each` : '');

export const videosLabel = (n) => (n === 1 ? '1 HD video' : `${n} HD videos`);
