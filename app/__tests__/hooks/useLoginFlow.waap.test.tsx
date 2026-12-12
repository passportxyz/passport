import React from "react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { UserRejectedRequestError } from "viem";

const connectAsync = vi.fn();
const failure = vi.fn();
const navigateToPage = vi.fn();
const connectDatastore = vi.fn();
const switchChainAsync = vi.fn();
let storedSession = false;
// window.ethereum, and the providers wagmi's connectors return.
const ethereum = { isMetaMask: true };
const otherWallet = {};
const waap = { id: "waap", name: "human.tech Wallet Protocol", type: "waap", getProvider: async () => ({}) };
const injected = { id: "injected", name: "Injected", type: "injected", getProvider: async () => ethereum };
const announcedConnector = (id: string, provider: object) => ({
  id,
  name: id,
  type: "injected",
  getProvider: async () => provider,
});
let connectors: object[] = [];
let account: Record<string, unknown> = {};
let dbAccessTokenStatus = "idle";
// The address the Passport session belongs to.
let sessionAddress: string | undefined;

vi.mock("wagmi", () => ({
  useAccount: () => account,
  useWalletClient: () => ({ data: { signMessage: vi.fn() } }),
  useSwitchChain: () => ({ switchChainAsync }),
  useConnect: () => ({ connectAsync, connectors }),
}));

vi.mock("../../context/datastoreConnectionContext", () => ({
  hasValidStoredSession: () => storedSession,
  useDatastoreConnectionContext: () => ({
    dbAccessTokenStatus,
    userAddress: sessionAddress,
    connect: connectDatastore,
  }),
}));

vi.mock("../../hooks/useCustomization", () => ({ useNavigateToPage: () => navigateToPage }));
vi.mock("../../hooks/useMessage", () => ({ useMessage: () => ({ failure }) }));
vi.mock("../../hooks/useWalletPicker", () => ({ openWalletPicker: vi.fn() }));
vi.mock("@datadog/browser-rum", () => ({ datadogRum: { addError: vi.fn() } }));

vi.mock("../../utils/waap", async () => {
  class ExternalWalletLoginError extends Error {
    override name = "ExternalWalletLoginError";
    constructor(
      readonly loginMethod: "injected" | "walletconnect",
      readonly walletRdns?: string
    ) {
      super(loginMethod);
    }
  }
  return {
    WAAP_CONNECTOR_ID: "waap",
    waapConnector: {},
    ExternalWalletLoginError,
    isExternalWalletLogin: (e: unknown) => (e as Error)?.name === "ExternalWalletLoginError",
    isWaaPConnector: (c?: { id: string }) => c?.id === "waap",
  };
});

import { LoginFlowProvider, useLoginFlow } from "../../hooks/useLoginFlow";
import { markOnboardingSeen } from "../../utils/onboardingStatus";
import { ExternalWalletLoginError } from "../../utils/waap";

const wrapper = ({ children }: { children: React.ReactNode }) => <LoginFlowProvider>{children}</LoginFlowProvider>;
const renderLoginFlow = () => renderHook(() => useLoginFlow(), { wrapper });

const signInWithWaap = async () => {
  const { result } = renderLoginFlow();
  await act(async () => {
    await result.current.signIn({ useWaap: true });
  });
};

beforeEach(() => {
  connectAsync.mockReset();
  failure.mockReset();
  navigateToPage.mockReset();
  connectDatastore.mockReset();
  switchChainAsync.mockReset();
  storedSession = false;
  connectors = [waap, injected];
  account = { isConnected: false };
  dbAccessTokenStatus = "idle";
  sessionAddress = undefined;
  (window as { ethereum?: object }).ethereum = ethereum;
  localStorage.clear();
});

describe("useLoginFlow: external wallet chosen in the WaaP window", () => {
  it("connects a WaaP account through the WaaP connector only", async () => {
    connectAsync.mockResolvedValue({});

    await signInWithWaap();

    expect(connectAsync).toHaveBeenCalledTimes(1);
    expect(connectAsync).toHaveBeenCalledWith({ connector: waap });
    expect(failure).not.toHaveBeenCalled();
  });

  it("hands a browser wallet over to wagmi's injected connector when none is announced", async () => {
    connectAsync.mockRejectedValueOnce(new ExternalWalletLoginError("injected")).mockResolvedValueOnce({});

    await signInWithWaap();

    expect(connectAsync).toHaveBeenNthCalledWith(2, { connector: injected });
    expect(failure).not.toHaveBeenCalled();
  });

  // The announced connector connects itself once the wallet approves, so it's the one to use:
  // connecting `injected` too would leave two connections for one wallet.
  it("uses the announced connector whose provider is window.ethereum", async () => {
    const rabby = announcedConnector("io.rabby", otherWallet);
    const metaMask = announcedConnector("io.metamask", ethereum);
    connectors = [waap, rabby, metaMask, injected];
    connectAsync.mockRejectedValueOnce(new ExternalWalletLoginError("injected")).mockResolvedValueOnce({});

    await signInWithWaap();

    expect(connectAsync).toHaveBeenCalledTimes(2);
    expect(connectAsync).toHaveBeenNthCalledWith(2, { connector: metaMask });
  });

  // With two extensions, window.ethereum may belong to a different wallet from the one picked.
  it("uses the connector of the wallet picked in WaaP's window, by its rdns", async () => {
    const rabby = announcedConnector("io.rabby", otherWallet);
    const metaMask = announcedConnector("io.metamask", ethereum);
    connectors = [waap, metaMask, rabby, injected];
    connectAsync.mockRejectedValueOnce(new ExternalWalletLoginError("injected", "io.rabby")).mockResolvedValueOnce({});

    await signInWithWaap();

    expect(connectAsync).toHaveBeenNthCalledWith(2, { connector: rabby });
  });

  it("falls back to MetaMask's announced connector when it wraps window.ethereum", async () => {
    const metaMask = announcedConnector("io.metamask", { wrapper: true });
    connectors = [waap, metaMask, injected];
    connectAsync.mockRejectedValueOnce(new ExternalWalletLoginError("injected")).mockResolvedValueOnce({});

    await signInWithWaap();

    expect(connectAsync).toHaveBeenNthCalledWith(2, { connector: metaMask });
  });

  it("explains that WalletConnect isn't available yet", async () => {
    connectAsync.mockRejectedValueOnce(new ExternalWalletLoginError("walletconnect"));

    await signInWithWaap();

    expect(connectAsync).toHaveBeenCalledTimes(1);
    expect(failure).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/WalletConnect sign-in isn't available yet/) })
    );
  });
});

// One login for the whole app (LoginFlowProvider): the header and Home share it.
describe("LoginFlowProvider", () => {
  const loggedIn = (connectorId: string) => {
    account = { isConnected: true, address: "0xabc", connector: { id: connectorId } };
    dbAccessTokenStatus = "connected";
    sessionAddress = "0xabc";
  };

  it("refuses to run outside the provider, instead of a private copy", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useLoginFlow())).toThrow(/inside LoginFlowProvider/);
  });

  it("gives every caller the same login state", async () => {
    const { result } = renderHook(() => [useLoginFlow(), useLoginFlow()] as const, { wrapper });
    account = { isConnected: true, address: "0xabc" };

    await act(async () => {
      await result.current[0].signIn({ useWaap: true });
    });

    expect(result.current[0].isBusy).toBe(true);
    expect(result.current[1].isBusy).toBe(true);
  });

  it.each(["isConnecting", "isReconnecting"])("is busy while wagmi is %s", (flag) => {
    account = { isConnected: false, [flag]: true };
    expect(renderLoginFlow().result.current.isBusy).toBe(true);
  });

  // Onboarding on an account's first login on this device, for every kind of wallet.
  it.each(["waap", "io.metamask"])("sends a first-time %s account to onboarding, once", async (connectorId) => {
    loggedIn(connectorId);
    const { result } = renderLoginFlow();

    await act(async () => {
      await result.current.signIn({ useWaap: true });
    });

    expect(navigateToPage).toHaveBeenCalledTimes(1);
    expect(navigateToPage).toHaveBeenCalledWith("wallet-onboarding");
    expect(result.current.isBusy).toBe(false);
  });

  it("sends an account that has seen onboarding on this device to the dashboard", async () => {
    loggedIn("waap");
    markOnboardingSeen("0xABC");
    const { result } = renderLoginFlow();

    await act(async () => {
      await result.current.signIn({ useWaap: true });
    });

    expect(navigateToPage).toHaveBeenCalledWith("dashboard");
  });

  it("shows onboarding again for a different account", async () => {
    loggedIn("waap");
    markOnboardingSeen("0xdef");
    const { result } = renderLoginFlow();

    await act(async () => {
      await result.current.signIn();
    });

    expect(navigateToPage).toHaveBeenCalledWith("wallet-onboarding");
  });

  // #4332 (B): a session still open for the previous account, e.g. kept by an unanswered link
  // signature, must not count as signing in the new one.
  it("asks for a session for the new account when the open one belongs to another", async () => {
    account = { isConnected: true, address: "0xabc", connector: { id: "waap" } };
    dbAccessTokenStatus = "connected";
    sessionAddress = "0xold";
    const { result } = renderLoginFlow();

    await act(async () => {
      await result.current.signIn({ useWaap: true });
    });

    expect(connectDatastore).toHaveBeenCalledWith("0xabc", expect.anything());
    expect(navigateToPage).not.toHaveBeenCalled();
    expect(result.current.isLoggingIn).toBe(true);
  });

  it("treats the same address in another letter case as the same account", async () => {
    account = { isConnected: true, address: "0xAbC", connector: { id: "waap" } };
    dbAccessTokenStatus = "connected";
    sessionAddress = "0xabc";
    const { result } = renderLoginFlow();

    await act(async () => {
      await result.current.signIn({ useWaap: true });
    });

    expect(connectDatastore).not.toHaveBeenCalled();
    expect(navigateToPage).toHaveBeenCalledTimes(1);
  });

  // The state lives for the whole session, so a finished login must leave it ready for the next.
  it("signs in again after a completed login", async () => {
    account = { isConnected: true, address: "0xabc", connector: { id: "waap" } };
    const { result, rerender } = renderLoginFlow();

    await act(async () => {
      await result.current.signIn({ useWaap: true });
    });
    expect(connectDatastore).toHaveBeenCalledTimes(1);

    dbAccessTokenStatus = "connected";
    sessionAddress = "0xabc";
    rerender();
    expect(navigateToPage).toHaveBeenCalledTimes(1);

    dbAccessTokenStatus = "idle";
    await act(async () => {
      await result.current.signIn({ useWaap: true });
    });
    expect(connectDatastore).toHaveBeenCalledTimes(2);
  });
});

// #4294: "Logging in…" waited forever when the WaaP window or the wallet's signature panel was closed
// with ✕, since neither reports anything. Only a reload cleared it.
describe("useLoginFlow: a sign-in that gets no answer", () => {
  it("can be cancelled while the WaaP window is open", async () => {
    connectAsync.mockReturnValue(new Promise(() => {}));
    const { result } = renderLoginFlow();
    act(() => {
      void result.current.signIn({ useWaap: true });
    });
    expect(result.current.isLoggingIn).toBe(true);

    act(() => result.current.cancelLogin());

    expect(result.current.isLoggingIn).toBe(false);
  });

  it("ignores the outcome of a cancelled sign-in", async () => {
    let fail!: (e: Error) => void;
    connectAsync.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    const { result } = renderLoginFlow();
    act(() => {
      void result.current.signIn({ useWaap: true });
    });
    act(() => result.current.cancelLogin());

    await act(async () => fail(new Error("Something broke")));

    expect(failure).not.toHaveBeenCalled();
  });

  it("gives up on the sign-in signature after the message's 5-minute lifetime, and says so", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      account = { isConnected: true, address: "0xabc", chainId: 1, chain: { id: 1 }, connector: { id: "io.metamask" } };
      connectDatastore.mockReturnValue(new Promise(() => {}));
      const { result } = renderLoginFlow();
      await act(async () => {
        await result.current.signIn();
      });
      expect(result.current.isLoggingIn).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
      });

      expect(result.current.isLoggingIn).toBe(false);
      expect(failure).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringMatching(/didn't answer/) })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  // Signing in by email can take minutes while the user fetches a code; only Cancel ends it.
  it("waits as long as it takes in the WaaP window", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      connectAsync.mockReturnValue(new Promise(() => {}));
      const { result } = renderLoginFlow();
      act(() => {
        void result.current.signIn({ useWaap: true });
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      });

      expect(result.current.isLoggingIn).toBe(true);
      expect(failure).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

// #4305: toasts showed raw library text ("…Version: viem@2.31.7"), and the same one twice.
describe("useLoginFlow: sign-in error messages", () => {
  const signInConnected = async () => {
    account = { isConnected: true, address: "0xabc", chainId: 1, chain: { id: 1 }, connector: { id: "waap" } };
    const { result } = renderLoginFlow();
    await act(async () => {
      await result.current.signIn();
    });
  };

  it("says the sign-in was cancelled when the wallet rejects the signature", async () => {
    const rejected = new UserRejectedRequestError(new Error("User rejected the request."));
    connectDatastore.mockRejectedValue(
      new Error("Failed to authenticate user with address: 0xabc. Error: UserRejectedRequestError", {
        cause: rejected,
      })
    );

    await signInConnected();

    expect(failure).toHaveBeenCalledTimes(1);
    expect(failure.mock.calls[0][0]).toEqual(
      expect.objectContaining({ message: "Sign-in cancelled in your wallet.", id: expect.any(String) })
    );
  });

  it("shows a plain message, never the library's text, for any other failure", async () => {
    connectDatastore.mockRejectedValue(
      new Error("Failed to authenticate user with address: 0xabc. Error: Details: boom. Version: viem@2.31.7")
    );

    await signInConnected();

    const shown = failure.mock.calls[0][0];
    expect(shown.message).toBe("We couldn't sign you in. Please try again.");
    expect(JSON.stringify(shown)).not.toMatch(/viem|0xabc|Version/);
  });

  it("keeps the app's own explanations", async () => {
    connectAsync.mockRejectedValueOnce(new ExternalWalletLoginError("walletconnect"));

    await signInWithWaap();

    expect(failure.mock.calls[0][0].message).toMatch(/WalletConnect sign-in isn't available yet/);
  });
});

// #4331: a saved session skipped the switch to Ethereum. On a chain the app doesn't support, the
// datastore then dropped the session at once and the app bounced between Home and Dashboard.
describe("useLoginFlow: wallet on a chain the app doesn't support", () => {
  // wagmi leaves `chain` undefined for a chain outside the app's config.
  const onUnsupportedChain = () => {
    account = { isConnected: true, address: "0xabc", chainId: 56, connector: { id: "io.metamask" } };
  };

  it("asks to switch to Ethereum even when a saved session would be reused", async () => {
    onUnsupportedChain();
    storedSession = true;
    switchChainAsync.mockResolvedValue({ id: 1 });

    const { result } = renderLoginFlow();
    await act(async () => {
      await result.current.signIn();
    });

    expect(switchChainAsync).toHaveBeenCalledWith({ chainId: 1 });
    expect(connectDatastore).toHaveBeenCalled();
  });

  it("stops, and says why, when the switch is refused", async () => {
    onUnsupportedChain();
    storedSession = true;
    switchChainAsync.mockRejectedValue(new Error("User rejected the request."));
    const { result } = renderLoginFlow();

    await act(async () => {
      await result.current.signIn();
    });

    expect(connectDatastore).not.toHaveBeenCalled();
    expect(failure).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/network Passport doesn't support/) })
    );
    expect(result.current.isLoggingIn).toBe(false);
  });

  it("reuses a saved session on a supported chain without a switch", async () => {
    account = { isConnected: true, address: "0xabc", chainId: 10, chain: { id: 10 }, connector: { id: "waap" } };
    storedSession = true;

    const { result } = renderLoginFlow();
    await act(async () => {
      await result.current.signIn();
    });

    expect(switchChainAsync).not.toHaveBeenCalled();
    expect(connectDatastore).toHaveBeenCalled();
  });
});
