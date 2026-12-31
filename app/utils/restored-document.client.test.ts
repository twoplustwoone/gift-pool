// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reloadIfDocumentMismatched } from './restored-document.client.ts';

const reload = vi.fn();

function loadDocument(renderedPath: string | null, urlPath: string) {
  document.head.innerHTML =
    renderedPath === null
      ? ''
      : `<meta name="rendered-path" content="${renderedPath}">`;
  vi.stubGlobal('location', { pathname: urlPath, reload });
  return reloadIfDocumentMismatched();
}

describe('reloadIfDocumentMismatched', () => {
  beforeEach(() => {
    sessionStorage.clear();
    reload.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('leaves a document that matches its URL alone', () => {
    expect(loadDocument('/friends', '/friends')).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads the login HTML restored under another URL (GIFTPOOL-UI-37)', () => {
    expect(loadDocument('/login', '/exchanges/abc')).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('starts the app rather than reloading twice in a row', () => {
    loadDocument('/login', '/exchanges/abc');
    expect(loadDocument('/login', '/exchanges/abc')).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('recovers again when the same tab is restored later', () => {
    loadDocument('/login', '/exchanges/abc');
    loadDocument('/exchanges/abc', '/exchanges/abc');
    expect(loadDocument('/login', '/exchanges/abc')).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does nothing without the meta tag', () => {
    expect(loadDocument(null, '/friends')).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(loadDocument('/login', '/exchanges/abc')).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
