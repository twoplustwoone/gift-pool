/**
 * @vitest-environment node
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyAffiliateTags } from './affiliate.server.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('applyAffiliateTags', () => {
  it('passes every URL through untouched when no network is configured', () => {
    vi.stubEnv('AMAZON_AFFILIATE_TAG', '');
    expect(applyAffiliateTags('https://www.amazon.com/dp/B0ABC123')).toEqual({
      url: 'https://www.amazon.com/dp/B0ABC123',
      network: null,
    });
  });

  it.each([
    'https://www.amazon.com/dp/B0ABC123',
    'https://amazon.co.uk/dp/B0ABC123',
    'https://www.amazon.de/dp/B0ABC123',
    'https://www.amazon.com.au/dp/B0ABC123',
  ])('tags %s when the Amazon tag is configured', (url) => {
    vi.stubEnv('AMAZON_AFFILIATE_TAG', 'giftpool-20');
    const result = applyAffiliateTags(url);
    expect(result.network).toBe('amazon');
    expect(new URL(result.url).searchParams.get('tag')).toBe('giftpool-20');
  });

  it('replaces a pre-existing tag instead of appending a second one', () => {
    vi.stubEnv('AMAZON_AFFILIATE_TAG', 'giftpool-20');
    const result = applyAffiliateTags(
      'https://www.amazon.com/dp/B0ABC123?tag=someoneelse-21&th=1',
    );
    const params = new URL(result.url).searchParams;
    expect(params.get('tag')).toBe('giftpool-20');
    expect(params.get('th')).toBe('1');
    expect(result.url.match(/tag=/g)).toHaveLength(1);
  });

  it.each([
    'https://example.com/amazon.com/fake',
    'https://notamazon.com/dp/B0ABC123',
    'https://amazon.com.evil.net/dp/B0ABC123',
    'https://amzn.to/abc',
  ])('does not tag non-Amazon host %s', (url) => {
    vi.stubEnv('AMAZON_AFFILIATE_TAG', 'giftpool-20');
    expect(applyAffiliateTags(url)).toEqual({ url, network: null });
  });

  it('passes through malformed and non-http URLs', () => {
    vi.stubEnv('AMAZON_AFFILIATE_TAG', 'giftpool-20');
    expect(applyAffiliateTags('not a url')).toEqual({
      url: 'not a url',
      network: null,
    });
    expect(applyAffiliateTags('javascript:alert(1)')).toEqual({
      url: 'javascript:alert(1)',
      network: null,
    });
  });

  it('passes Etsy links through untouched when no Awin ID is set', () => {
    vi.stubEnv('ETSY_AWIN_AFFILIATE_ID', undefined);
    const url = 'https://www.etsy.com/listing/1234567890/handmade-mug';
    expect(applyAffiliateTags(url)).toEqual({ url, network: null });
  });

  it('passes Etsy links through untouched when the Awin ID is blank', () => {
    vi.stubEnv('ETSY_AWIN_AFFILIATE_ID', '');
    const url = 'https://www.etsy.com/listing/1234567890/handmade-mug';
    expect(applyAffiliateTags(url)).toEqual({ url, network: null });
  });

  it('wraps an Etsy listing in an Awin deeplink', () => {
    vi.stubEnv('ETSY_AWIN_AFFILIATE_ID', '987654');
    const original = 'https://www.etsy.com/listing/1234567890/handmade-mug';
    const result = applyAffiliateTags(original);
    expect(result.network).toBe('etsy');
    const deeplink = new URL(result.url);
    expect(deeplink.host).toBe('www.awin1.com');
    expect(deeplink.pathname).toBe('/cread.php');
    expect(deeplink.searchParams.get('awinmid')).toBe('6220');
    expect(deeplink.searchParams.get('awinaffid')).toBe('987654');
    expect(deeplink.searchParams.get('ued')).toBe(original);
  });

  it('round-trips an Etsy URL that already carries several params', () => {
    vi.stubEnv('ETSY_AWIN_AFFILIATE_ID', '987654');
    const original =
      'https://www.etsy.com/listing/1234567890/handmade-mug?ref=hp_prn&variation0=12345';
    const result = applyAffiliateTags(original);
    expect(new URL(result.url).searchParams.get('ued')).toBe(original);
  });

  it.each([
    'https://www.etsy.com/listing/1234567890/handmade-mug',
    'https://www.etsy.com/uk/listing/1234567890/handmade-mug',
    'https://etsy.com/listing/1234567890/handmade-mug',
  ])('tags %s when the Awin ID is configured', (url) => {
    vi.stubEnv('ETSY_AWIN_AFFILIATE_ID', '987654');
    const result = applyAffiliateTags(url);
    expect(result.network).toBe('etsy');
    expect(new URL(result.url).searchParams.get('ued')).toBe(url);
  });

  it.each([
    'https://etsy.com.evil.test/listing/1234567890/handmade-mug',
    'https://notetsy.com/listing/1234567890/handmade-mug',
  ])('does not tag non-Etsy host %s', (url) => {
    vi.stubEnv('ETSY_AWIN_AFFILIATE_ID', '987654');
    expect(applyAffiliateTags(url)).toEqual({ url, network: null });
  });

  // Pins the host pattern against being broadened to Amazon's multi-TLD
  // shape. Etsy has no country storefronts, so etsy.co.uk is somebody else.
  it.each([
    'https://www.etsy.co.uk/listing/1234567890/handmade-mug',
    'https://www.etsy.de/listing/1234567890/handmade-mug',
  ])('does not tag country-TLD lookalike %s', (url) => {
    vi.stubEnv('ETSY_AWIN_AFFILIATE_ID', '987654');
    expect(applyAffiliateTags(url)).toEqual({ url, network: null });
  });

  it('sends each host to its own network when both are configured', () => {
    vi.stubEnv('AMAZON_AFFILIATE_TAG', 'giftpool-20');
    vi.stubEnv('ETSY_AWIN_AFFILIATE_ID', '987654');
    expect(
      applyAffiliateTags('https://www.amazon.com/dp/B0ABC123').network,
    ).toBe('amazon');
    expect(
      applyAffiliateTags('https://www.etsy.com/listing/1234567890/handmade-mug')
        .network,
    ).toBe('etsy');
  });
});
