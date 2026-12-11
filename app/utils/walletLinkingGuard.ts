import { useSyncExternalStore } from "react";

// Set while a wallet is being linked. Connecting the wallet to link (often MetaMask) makes wagmi's
// injected connector auto-connect and become the active connection, so the active address briefly
// changes. That must not log the user out; restoreActiveConnection (waapLinking.ts) undoes it.
let linkInProgress = false;
const listeners = new Set<() => void>();

export const setWalletLinkInProgress = (value: boolean) => {
  if (linkInProgress === value) return;
  linkInProgress = value;
  listeners.forEach((listener) => listener());
};

export const isWalletLinkInProgress = () => linkInProgress;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * The guard as React state, so an effect that skips while a link runs checks again once it ends.
 * If restoring the WaaP connection failed, the linked wallet is still active then, and the check
 * must see it (review on #3959).
 */
export const useWalletLinkInProgress = () => useSyncExternalStore(subscribe, isWalletLinkInProgress, () => false);
