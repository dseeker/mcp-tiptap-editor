// Test setup configuration
import { beforeAll, afterEach } from "bun:test";
import { JSDOM } from "jsdom";

// Setup global DOM for TipTap tests
beforeAll(() => {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'http://localhost',
  });

  // Make DOM globals available
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  (global as any).navigator = dom.window.navigator;
  (global as any).Node = dom.window.Node;
  (global as any).HTMLElement = dom.window.HTMLElement;

  // Mock requestAnimationFrame
  (global as any).requestAnimationFrame = (callback: (timestamp: number) => void) => {
    setTimeout(callback, 0);
    return 0;
  };

  // Mock cancelAnimationFrame
  (global as any).cancelAnimationFrame = () => {};
});

afterEach(() => {
  // Clean up any test state
});