// --- React Methods
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

// --- Shared data context

// --- Components
import { hasValidStoredSession, useDatastoreConnectionContext } from "../context/datastoreConnectionContext";
import { useNavigateToPage, type Page } from "../hooks/useCustomization";

import { datadogRum } from "@datadog/browser-rum";
import { useMessage } from "./useMessage";
import { useAccount, useWalletClient, useSwitchChain, useConnect, type Connector } from "wagmi";
import { openWalletPicker } from "./useWalletPicker";
import { BaseError, UserRejectedRequestError } from "viem";
import {
  isExternalWalletLogin,
  isWaaPConnector,
  WAAP_CONNECTOR_ID,
  WAAP_CONNECTOR_NAME,
  waapConnector,
} from "../utils/waap";
import { hasSeenOnboarding } from "../utils/onboardingStatus";

type LoginStep = "NOT_STARTED" | "PENDING_WALLET_CONNECTION" | "PENDING_DATABASE_CONNECTION" | "DONE";

type SignInOptions = { useWaap?: boolean };

export type LoginFlowState = {
  loginStep: LoginStep;
  isLoggingIn: boolean;
  /** A login is running (from any button), or the wallet is connecting or reconnecting on its own. */
  isBusy: boolean;
  signIn: (options?: SignInOptions) => void;
  /** End the running sign-in. Whatever its wallet answers afterwards is ignored. */
  cancelLogin: () => void;
};

// The sign-in message's own lifetime (SIWE_EXPIRATION_MS in datastoreConnectionContext): a signature
// after it is refused anyway, so stop waiting then. A wallet's panel closed with ✕ never answers.
export const SIGN_IN_SIGNATURE_TIMEOUT_MS = 5 * 60 * 1000;

/** An error whose message is written for the user. Any other error is shown as a plain message. */
class SignInError extends Error {
  override name = "SignInError";
}

// The wallet's rejection can arrive wrapped, e.g. by the datastore's authentication error (`cause`).
const isUserRejection = (e: unknown): boolean => {
  let err: unknown = e;
  for (let depth = 0; err && depth < 10; depth++) {
    if (err instanceof UserRejectedRequestError) return true;
    if (err instanceof BaseError && err.walk((inner) => inner instanceof UserRejectedRequestError)) return true;
    if ((err as { code?: unknown }).code === 4001) return true;
    err = (err as { cause?: unknown }).cause;
  }
  return false;
};

const SIGN_IN_FAILED = "We couldn't sign you in. Please try again.";

// WaaP's login window offers window.ethereum ("MetaMask" or "Browser Wallet"). Connect it through
// the wallet's own EIP-6963 connector when one is announced: that connector connects itself as soon
// as the wallet approves (wagmi injected onAccountsChanged → onConnect), so connecting the generic
// `injected` connector as well would leave two connections for one wallet, and disconnecting either
// revokes the site's MetaMask permission for both. `injected` is the fallback.
// `walletRdns` is the wallet the user picked in WaaP's window. wagmi names each EIP-6963 connector by
// its rdns, so it is an exact match even with several extensions installed.
const findBrowserWalletConnector = async (
  connectors: readonly Connector[],
  walletRdns?: string
): Promise<Connector | undefined> => {
  const ethereum =
    typeof window === "undefined" ? undefined : (window as { ethereum?: { isMetaMask?: boolean } }).ethereum;
  const announced = connectors.filter((c) => c.type === "injected" && c.id !== "injected" && !isWaaPConnector(c));
  const picked = walletRdns ? announced.find((c) => c.id === walletRdns) : undefined;
  if (picked) return picked;
  if (ethereum) {
    for (const connector of announced) {
      if ((await connector.getProvider().catch(() => undefined)) === ethereum) return connector;
    }
    // A wallet may announce a wrapper rather than window.ethereum itself.
    if (ethereum.isMetaMask) {
      const metaMask = announced.find((c) => c.id === "io.metamask");
      if (metaMask) return metaMask;
    }
  }
  return connectors.find((c) => c.id === "injected");
};

// The login flow's state. Mounted once by LoginFlowProvider, so every sign-in button (Home, the
// header) shares one login: one loading state and one place that decides where to go after it.
const useLoginFlowState = (): LoginFlowState => {
  const { address, isConnected, isConnecting, isReconnecting, chainId, chain } = useAccount();
  const { data: walletClient } = useWalletClient();
  const { switchChainAsync } = useSwitchChain();
  const { connectAsync, connectors } = useConnect();
  const {
    dbAccessTokenStatus,
    userAddress: sessionAddress,
    connect: connectDatastore,
  } = useDatastoreConnectionContext();
  // A session counts only for the account it was opened for. One can outlive its account for a
  // moment, e.g. while an unanswered link signature holds off the account-switch check (#4332).
  const hasSessionForAddress =
    dbAccessTokenStatus === "connected" && !!address && sessionAddress?.toLowerCase() === address.toLowerCase();
  const [enabled, setEnabled] = useState(false);
  const [loginStep, setLoginStep] = useState<LoginStep>("NOT_STARTED");
  const isConnectingToDatabaseRef = useRef<boolean>(false);
  const { failure } = useMessage();
  const navigateToPage = useNavigateToPage();

  const initiateLogin = useCallback(() => {
    setEnabled(true);
  }, []);

  // This state lives for the whole session, so each login must leave it clean for the next one.
  const resetLogin = useCallback(() => {
    setEnabled(false);
    isConnectingToDatabaseRef.current = false;
  }, []);

  // Each sign-in gets an id. A cancelled or timed-out one may still answer later (the WaaP window and
  // a wallet's signature request can't be withdrawn); its outcome must not reset or toast over the
  // next attempt (#4294).
  const attempt = useRef(0);
  const cancelLogin = useCallback(() => {
    attempt.current++;
    resetLogin();
  }, [resetLogin]);

  // A short message the user can act on, never a library's text (#4305). The raw error is logged by
  // the caller. The id stops the same message stacking when two attempts fail the same way.
  const showConnectionError = useCallback(
    (e: unknown) => {
      const cancelled = isUserRejection(e);
      const message = cancelled
        ? "Sign-in cancelled in your wallet."
        : e instanceof SignInError
          ? e.message
          : SIGN_IN_FAILED;
      failure({
        title: cancelled ? "Sign-in cancelled" : "Connection Error",
        message,
        id: `connection-error:${message}`,
      });
    },
    [failure]
  );

  useEffect(() => {
    const newLoginStep = (() => {
      if (!enabled) return "NOT_STARTED";
      else if (!isConnected) return "PENDING_WALLET_CONNECTION";
      else if (!hasSessionForAddress) return "PENDING_DATABASE_CONNECTION";
      else return "DONE";
    })();

    if (newLoginStep !== loginStep) {
      setLoginStep(newLoginStep);
    }
  }, [enabled, isConnected, hasSessionForAddress, loginStep]);

  useEffect(() => {
    // Ensure address is available before navigating (prevents race condition). `enabled` is already
    // false on the render after resetLogin below, while loginStep still reads DONE: navigate once.
    if (!enabled || loginStep !== "DONE" || !address) return;
    // Onboarding on an account's first login on this device, whatever the wallet; the dashboard after.
    const target: Page = hasSeenOnboarding(address) ? "dashboard" : "wallet-onboarding";
    // Navigate once, then end this login, so the shared state is idle until the next sign-in.
    resetLogin();
    navigateToPage(target);
  }, [enabled, loginStep, address, navigateToPage, resetLogin]);

  useEffect(() => {
    (async () => {
      if (
        // `enabled` too: after a failed attempt resetLogin clears the ref at once, while loginStep
        // still reads PENDING until the next render. A render in between would try again and show
        // the error twice (#4305).
        enabled &&
        !isConnectingToDatabaseRef.current &&
        loginStep === "PENDING_DATABASE_CONNECTION" &&
        address &&
        walletClient
      ) {
        isConnectingToDatabaseRef.current = true;
        const id = attempt.current;
        try {
          // Ensure wallet is on mainnet before signing SIWE message
          // This fixes an issue where AppKit caches the last chain selection,
          // causing smart wallet signatures to fail verification on the backend.
          // A still-valid saved session is reused without signing, so no switch is needed then,
          // unless the wallet is on a chain the app doesn't support (wagmi leaves `chain` unset):
          // the datastore drops any session there at once, and the app would bounce between Home
          // and Dashboard (#4331).
          const onUnsupportedChain = !chain;
          if (chainId !== 1 && (onUnsupportedChain || !hasValidStoredSession(address))) {
            try {
              await switchChainAsync({ chainId: 1 });
            } catch (switchError) {
              if (onUnsupportedChain) {
                throw new SignInError(
                  "Your wallet is on a network Passport doesn't support. Switch it to Ethereum and sign in again."
                );
              }
              // If switch fails, continue anyway - the SIWE message will still specify chainId: 1
              console.warn("Could not switch to mainnet before signing:", switchError);
            }
          }
          await connectDatastore(address, walletClient);
        } catch (e) {
          console.error("Error connecting to database", e);
          // Cancelled or timed out meanwhile: already reset, and the user was told.
          if (attempt.current !== id) return;
          resetLogin();
          datadogRum.addError(e);
          showConnectionError(e);
        }
      }
    })();
  }, [
    enabled,
    loginStep,
    address,
    walletClient,
    connectDatastore,
    showConnectionError,
    resetLogin,
    chainId,
    chain,
    switchChainAsync,
  ]);

  // A sign-in signature left unanswered ends with the message's lifetime. The WaaP window step has
  // no limit: signing in by email can take minutes while the user fetches a code; Cancel ends it.
  useEffect(() => {
    if (!enabled || loginStep !== "PENDING_DATABASE_CONNECTION") return;
    const timer = setTimeout(() => {
      cancelLogin();
      failure({
        title: "Sign-in timed out",
        message: "Your wallet didn't answer the sign-in request. Please try again.",
        id: "connection-error:timeout",
      });
    }, SIGN_IN_SIGNATURE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [enabled, loginStep, cancelLogin, failure]);

  const isLoggingIn = loginStep !== "DONE" && loginStep !== "NOT_STARTED";
  const isBusy = isLoggingIn || !!isConnecting || !!isReconnecting;

  const signIn = useCallback(
    async (options?: SignInOptions) => {
      const id = ++attempt.current;
      try {
        initiateLogin();
        if (!isConnected) {
          if (options?.useWaap) {
            // Connect the onboarding flow directly through WaaP (Human Wallet) instead of the
            // generic wallet-select modal. The WaaP wagmi connector opens WaaP's email/social
            // login and initializes its own provider on connect; the rest of the SIWE/datastore
            // flow below is unchanged.
            // Prefer the connector registered on the config; fall back to the connector factory
            // directly (connectAsync accepts a CreateConnectorFn and sets it up on the fly).
            const registered = connectors.find((c) => c.id === WAAP_CONNECTOR_ID || c.name === WAAP_CONNECTOR_NAME);
            try {
              await connectAsync({ connector: registered ?? waapConnector });
            } catch (e) {
              if (!isExternalWalletLogin(e)) throw e;
              if (e.loginMethod === "walletconnect") {
                throw new SignInError(
                  "WalletConnect sign-in isn't available yet. Use a browser wallet such as MetaMask."
                );
              }
              const browserWallet = await findBrowserWalletConnector(connectors, e.walletRdns);
              if (!browserWallet) throw new SignInError("No browser wallet found.");
              await connectAsync({ connector: browserWallet });
            }
          } else {
            // External wallets: the picker resolves false if the user closes it without connecting.
            const connected = await openWalletPicker();
            if (!connected && attempt.current === id) resetLogin();
          }
        }
      } catch (e) {
        console.error("Error connecting wallet", e);
        // Cancelled meanwhile: already reset, and a newer sign-in may be running.
        if (attempt.current !== id) return;
        // Closing the wallet's login window is a cancel, not a failure: no error toast.
        if (!isUserRejection(e)) showConnectionError(e);
        resetLogin();
      }
    },
    [initiateLogin, isConnected, showConnectionError, resetLogin, connectAsync, connectors]
  );

  return useMemo(
    () => ({ loginStep, isLoggingIn, isBusy, signIn, cancelLogin }),
    [loginStep, isLoggingIn, isBusy, signIn, cancelLogin]
  );
};

const LoginFlowContext = createContext<LoginFlowState | undefined>(undefined);

// Mount once, inside the router (navigation) and the datastore connection provider.
export const LoginFlowProvider = ({ children }: { children: React.ReactNode }) => {
  const state = useLoginFlowState();
  return <LoginFlowContext.Provider value={state}>{children}</LoginFlowContext.Provider>;
};

export const useLoginFlow = (): LoginFlowState => {
  const state = useContext(LoginFlowContext);
  // Throw rather than fall back to a private copy: separate copies are what made the header and
  // Home disagree about whether a login was running.
  if (!state) throw new Error("useLoginFlow must be used inside LoginFlowProvider");
  return state;
};
