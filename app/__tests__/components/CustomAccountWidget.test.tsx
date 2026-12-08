import React from "react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const cancelLogin = vi.fn();
let loginFlow = { signIn: vi.fn(), cancelLogin, isBusy: false, isLoggingIn: false };
const WALLET = "0x1234567890123456789012345678901234567890";
let account: { address?: string; isConnected: boolean; connector?: { id: string } } = { isConnected: false };
let session: { dbAccessTokenStatus: string; userAddress?: string } = { dbAccessTokenStatus: "idle" };

vi.mock("wagmi", () => ({
  useAccount: () => account,
  useChainId: () => 1,
  useEnsName: () => ({ data: undefined }),
}));
vi.mock("../../hooks/useLoginFlow", () => ({ useLoginFlow: () => loginFlow }));
vi.mock("../../hooks/useBreakpoint", () => ({ useBreakpoint: () => true }));
vi.mock("../../hooks/useCustomDisconnect", () => ({ useCustomDisconnect: () => ({ disconnect: vi.fn() }) }));
vi.mock("../../hooks/useCustomization", () => ({ useNavigateToPage: () => vi.fn() }));
vi.mock("../../context/datastoreConnectionContext", () => ({
  useDatastoreConnectionContext: () => ({ disconnect: vi.fn(), ...session }),
}));
vi.mock("../../utils/waap", () => ({ WAAP_CONNECTOR_ID: "waap", WAAP_WALLET_URL: "https://waap.test" }));

import { CustomAccountWidget } from "../../components/CustomAccountWidget";

// #4294: a sign-in started from the header showed a disabled "Connecting..." with no way out.
describe("CustomAccountWidget while signing in", () => {
  beforeEach(() => {
    cancelLogin.mockClear();
    loginFlow = { signIn: vi.fn(), cancelLogin, isBusy: false, isLoggingIn: false };
    account = { isConnected: false };
    session = { dbAccessTokenStatus: "idle" };
  });

  it("offers Cancel while a sign-in runs", () => {
    loginFlow = { ...loginFlow, isBusy: true, isLoggingIn: true };
    render(<CustomAccountWidget />);

    fireEvent.click(screen.getByRole("button", { name: "Cancel sign-in" }));

    expect(cancelLogin).toHaveBeenCalledTimes(1);
  });

  it("offers no Cancel while wagmi only reconnects on its own", () => {
    loginFlow = { ...loginFlow, isBusy: true, isLoggingIn: false };
    render(<CustomAccountWidget />);

    expect(screen.queryByRole("button", { name: "Cancel sign-in" })).toBeNull();
    expect(screen.getByText("Connecting...")).toBeTruthy();
  });
});

// #4293: while the page loads, wagmi restores the wallet before any Passport session exists, so
// the header showed the wallet as connected while the page said "Connect wallet".
describe("CustomAccountWidget without a Passport session", () => {
  const accountButton = () => screen.queryByRole("button", { expanded: false });

  beforeEach(() => {
    loginFlow = { signIn: vi.fn(), cancelLogin, isBusy: false, isLoggingIn: false };
    account = { address: WALLET, isConnected: true, connector: { id: "io.metamask" } };
  });

  it("offers Connect Wallet while the wallet is connected but not signed in", () => {
    session = { dbAccessTokenStatus: "idle" };
    render(<CustomAccountWidget />);

    expect(screen.getByText("Connect Wallet")).toBeTruthy();
    expect(accountButton()).toBeNull();
  });

  it("signs the connected wallet in from Connect Wallet", () => {
    session = { dbAccessTokenStatus: "idle" };
    render(<CustomAccountWidget />);

    fireEvent.click(screen.getByText("Connect Wallet"));

    expect(loginFlow.signIn).toHaveBeenCalledWith({ useWaap: true });
  });

  it("offers Connect Wallet when the session belongs to another address", () => {
    session = { dbAccessTokenStatus: "connected", userAddress: "0x9999999999999999999999999999999999999999" };
    render(<CustomAccountWidget />);

    expect(screen.getByText("Connect Wallet")).toBeTruthy();
  });

  it("shows the account once signed in, whatever the address's letter case", () => {
    session = { dbAccessTokenStatus: "connected", userAddress: WALLET.toUpperCase().replace("0X", "0x") };
    render(<CustomAccountWidget />);

    expect(screen.queryByText("Connect Wallet")).toBeNull();
    expect(accountButton()).not.toBeNull();
  });
});
