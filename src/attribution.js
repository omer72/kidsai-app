// One attribution record for RevenueCat subscriber attributes, on every
// platform: the Play install referrer (Android) and kidsit.ai app links
// (Universal Links / App Links, including https://kidsit.ai/app?...).
//
// The source follows the funnel rule (resolveFunnelSource in appLinks.js), so
// the funnel and RevenueCat name the same channel. medium / campaign / content
// come from whichever touch supplied that source. ct is the App Store
// campaign token from the link.
//
// RevenueCat names: $mediaSource = utm_source, $campaign = utm_campaign,
// $adGroup = utm_medium, $creative = utm_content (the mapping the Play
// referrer already used). Custom: app_store_ct, paywall_entry.
// No identifiers: nothing here names a person or a device.

import { resolveFunnelSource, sourceToken } from './appLinks.js';
import { normalizePaywallEntry } from './funnel.js';

const VALUE_RE = /^[A-Za-z0-9][A-Za-z0-9_.\-]{0,59}$/;

function clean(value) {
  const v = String(value ?? '').trim();
  return VALUE_RE.test(v) ? v : null;
}

// install: parsed Play referrer { source, medium, campaign, content } or null.
// link: the stored app link (readAppLink) or null.
export function resolveAttribution({ install = null, link = null } = {}) {
  const source = resolveFunnelSource({ install: install?.source, link });
  if (!source) return null;
  const fromInstall = !!install && sourceToken(install.source) === source;
  const origin = fromInstall ? install : (link?.utm || {});
  return {
    source,
    medium: clean(origin.medium),
    campaign: clean(origin.campaign),
    content: clean(origin.content),
    ct: sourceToken(link?.ct),
  };
}

export function attributionAttributes(attribution) {
  if (!attribution?.source) return {};
  const attrs = { $mediaSource: attribution.source };
  if (attribution.campaign) attrs.$campaign = attribution.campaign;
  if (attribution.medium) attrs.$adGroup = attribution.medium;
  if (attribution.content) attrs.$creative = attribution.content;
  if (attribution.ct) attrs.app_store_ct = attribution.ct;
  return attrs;
}

export function paywallEntryAttributes(entry) {
  const value = normalizePaywallEntry(entry);
  return value ? { paywall_entry: value } : {};
}
