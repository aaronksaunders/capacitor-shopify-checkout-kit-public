/**
 * A minimal observable value for state that lives outside React (cart, settings, last order), read
 * in components with `useStore`. Keeping state here, not in components, means it is created once,
 * whatever React's StrictMode does with renders and effects.
 */
import { useSyncExternalStore } from 'react';

/** A value with change notifications, shaped for `useSyncExternalStore`. */
export interface Store<T> {
  /** The current value. The same object until `set` replaces it. */
  get(): T;
  /** Replaces the value (or derives it from the old one) and notifies subscribers. */
  set(next: T | ((previous: T) => T)): void;
  /** Calls `listener` after every change; returns the function that unsubscribes. */
  subscribe(listener: () => void): () => void;
}

/** The read side of a store: enough for `useStore`. The cart store exposes only this. */
export type Readable<T> = Pick<Store<T>, 'get' | 'subscribe'>;

/** Creates a store holding `initial`. */
export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      value = typeof next === 'function' ? (next as (previous: T) => T)(value) : next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Subscribes the calling component to a store and returns its current value. */
export function useStore<T>(store: Readable<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
