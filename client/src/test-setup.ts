import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
import { dismissToast } from './components/Toast';
import { clearLingers } from './data/linger';

afterEach(() => {
  cleanup();
  clearLingers();
  dismissToast(); // the toast store is module-level: do not leak one into the next test
});

// jsdom has no ResizeObserver; the virtual lists and a few components observe sizes with it.
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
