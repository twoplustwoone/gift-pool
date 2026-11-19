// Affiliate link rewriting. Each network is a registry entry; networks are
// inert until their env var is configured, so the app works untagged out of
// the box. The /out redirect route is the only caller — links never carry
// affiliate tags in rendered pages or copied URLs.

type AffiliateNetwork = {
  name: string;
  enabled: () => boolean;
  matches: (url: URL) => boolean;
  rewrite: (url: URL) => URL;
};

// amazon.com, amazon.co.uk, amazon.de, www.amazon.com.au, …
// (amzn.to short links are deliberately untagged — resolving them would need
// an extra outbound request per click.)
const AMAZON_HOST = /(^|\.)amazon\.[a-z]{2,3}(\.[a-z]{2})?$/i;

// Etsy localises by path (etsy.com/uk/listing/…), never by country TLD, so
// this stays a single host unlike the Amazon pattern above.
const ETSY_HOST = /(^|\.)etsy\.com$/i;

// Etsy's advertiser id in Awin's catalogue. Advertiser ids are the same for
// every publisher, so this is a constant rather than a per-deployment env var.
// The value itself came from third-party documentation, not from Awin: confirm
// it in the Awin dashboard before ETSY_AWIN_AFFILIATE_ID is ever set, because
// a wrong id still produces a working redirect that earns nothing.
const ETSY_AWIN_MERCHANT_ID = '6220';

const networks: AffiliateNetwork[] = [
  {
    name: 'amazon',
    enabled: () => Boolean(process.env.AMAZON_AFFILIATE_TAG),
    matches: (url) => AMAZON_HOST.test(url.hostname),
    rewrite: (url) => {
      // set() replaces any pre-existing tag so another associate's tag in a
      // pasted URL never wins over ours.
      url.searchParams.set('tag', process.env.AMAZON_AFFILIATE_TAG!);
      return url;
    },
  },
  {
    name: 'etsy',
    enabled: () => Boolean(process.env.ETSY_AWIN_AFFILIATE_ID),
    matches: (url) => ETSY_HOST.test(url.hostname),
    rewrite: (url) => {
      // Awin carries the destination in a `ued` param, so this builds a fresh
      // deeplink rather than editing the product URL. URLSearchParams owns the
      // escaping; concatenating an encoded string loses nested query params.
      const deeplink = new URL('https://www.awin1.com/cread.php');
      deeplink.searchParams.set('awinmid', ETSY_AWIN_MERCHANT_ID);
      deeplink.searchParams.set(
        'awinaffid',
        process.env.ETSY_AWIN_AFFILIATE_ID!,
      );
      deeplink.searchParams.set('ued', url.toString());
      return deeplink;
    },
  },
  // Future networks (e.g. Sovrn/Skimlinks wrapper redirects) slot in here.
];

export function applyAffiliateTags(rawUrl: string): {
  url: string;
  network: string | null;
} {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { url: rawUrl, network: null };
    }
    const network = networks.find((n) => n.enabled() && n.matches(parsed));
    if (!network) return { url: rawUrl, network: null };
    return { url: network.rewrite(parsed).toString(), network: network.name };
  } catch {
    return { url: rawUrl, network: null };
  }
}
