// Test setup configuration
import { beforeAll, afterEach } from 'bun:test';
import { JSDOM } from 'jsdom';

// Setup global DOM for TipTap tests
beforeAll(() => {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'http://localhost'
  });

  // Make DOM globals available
  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).navigator = dom.window.navigator;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;

  // Mock requestAnimationFrame
  (globalThis as Record<string, unknown>).requestAnimationFrame = (
    callback: (timestamp: number) => void
  ) => {
    setTimeout(callback, 0);
    return 0;
  };

  // Mock cancelAnimationFrame
  (globalThis as Record<string, unknown>).cancelAnimationFrame = () => {};
});

afterEach(() => {
  // Clean up any test state
});
