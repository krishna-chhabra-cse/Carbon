import test from 'node:test';
import assert from 'node:assert/strict';
import { PACKS, inr, perVideo, videosLabel } from './pricing.js';

test('pricing: ₹99 one, ₹249 for 3, ₹599 for 10', () => {
  assert.deepEqual(PACKS.map((p) => [inr(p.amount), p.credits]), [['₹99', 1], ['₹249', 3], ['₹599', 10]]);
});

test('pricing: per-video price for packs only, and labels', () => {
  assert.equal(perVideo(PACKS[0]), '');
  assert.equal(perVideo(PACKS[1]), '₹83 each');
  assert.equal(perVideo(PACKS[2]), '₹60 each');
  assert.equal(videosLabel(1), '1 HD video');
  assert.equal(videosLabel(3), '3 HD videos');
  assert.equal(inr(150000), '₹1,500');
});
