import { useSyncExternalStore } from 'react';

/** Tiny observable store for transient app state. */
export function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  const store = {
    get: () => value,
    set(next: T | ((prev: T) => T)) {
      value = typeof next === 'function' ? (next as (p: T) => T)(value) : next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    use(): T {
      return useSyncExternalStore(store.subscribe, store.get);
    },
  };
  return store;
}

export interface Toast {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
}
export const toasts = createStore<Toast[]>([]);
let toastId = 0;
export function toast(message: string, action?: Toast['action'], ms = 3500) {
  const id = ++toastId;
  // the same message again replaces the one showing instead of stacking up
  toasts.set((t) => [...t.filter((x) => x.message !== message).slice(-2), { id, message, action }]);
  setTimeout(() => toasts.set((t) => t.filter((x) => x.id !== id)), ms);
}

export function errorMessage(e: unknown) {
  if (e instanceof Error) return e.message;
  return String(e);
}
