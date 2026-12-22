import assert from 'node:assert/strict';
import test from 'node:test';
import { attributionAttributes, paywallEntryAttributes, resolveAttribution } from '../src/attribution.js';
import { parseAppLink } from '../src/appLinks.js';

const link = (url) => parseAppLink(url);

test('an app link with UTMs maps to the RevenueCat attribution attributes', () => {
  const a = resolveAttribution({ link: link('https://kidsit.ai/app?l=he&p=yeled-mitparek-bematanot&utm_source=instagram&utm_medium=social&utm_campaign=2612-gift-meltdown&utm_content=he-reel-01&ct=instagram-2612-gift-meltdown') });
  assert.deepEqual(attributionAttributes(a), {
    $mediaSource: 'instagram',
    $campaign: '2612-gift-meltdown',
    $adGroup: 'social',
    $creative: 'he-reel-01',
    app_store_ct: 'instagram-2612-gift-meltdown',
  });
});

test('the Play referrer wins, with its own medium / campaign / content', () => {
  const a = resolveAttribution({
    install: { source: 'tiktok', medium: 'video', campaign: '2612-sleep', content: 'en-video-02' },
    link: link('https://kidsit.ai/en/blog/x?utm_source=instagram&utm_campaign=other'),
  });
  assert.deepEqual(attributionAttributes(a), { $mediaSource: 'tiktok', $campaign: '2612-sleep', $adGroup: 'video', $creative: 'en-video-02' });
});

test('a generic site referrer gives way to a more specific link, and takes the link fields', () => {
  const a = resolveAttribution({
    install: { source: 'kidsit.ai', medium: 'home', campaign: 'he-home', content: 'hero' },
    link: link('https://kidsit.ai/app?utm_source=whatsapp&utm_medium=community&utm_campaign=2612-groups'),
  });
  assert.equal(a.source, 'whatsapp');
  assert.equal(a.medium, 'community');
  assert.equal(a.campaign, '2612-groups');
});

test('no touch, no attributes', () => {
  assert.equal(resolveAttribution({}), null);
  assert.deepEqual(attributionAttributes(null), {});
});

test('a bare kidsit.ai link is the site source', () => {
  assert.deepEqual(attributionAttributes(resolveAttribution({ link: link('https://kidsit.ai/he/blog/abc') })), { $mediaSource: 'kidsit.ai' });
});

test('bad values are dropped, not sent', () => {
  const a = resolveAttribution({ install: { source: 'google-play', medium: 'x y', campaign: '<script>', content: '' } });
  assert.deepEqual(attributionAttributes(a), { $mediaSource: 'google-play' });
});

test('paywall_entry is a closed list', () => {
  assert.deepEqual(paywallEntryAttributes('digest'), { paywall_entry: 'digest' });
  assert.deepEqual(paywallEntryAttributes('free_limit'), {});
  assert.deepEqual(paywallEntryAttributes('SETTINGS'), { paywall_entry: 'settings' });
  assert.deepEqual(paywallEntryAttributes('somewhere'), {});
  assert.deepEqual(paywallEntryAttributes(undefined), {});
});
