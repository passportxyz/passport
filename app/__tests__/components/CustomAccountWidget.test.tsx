import React from "react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const cancelLogin = vi.fn();
let loginFlow = { signIn: vi.fn(), cancelLogin, isBusy: false, isLoggingIn: false };

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: undefined, isConnected: false, connector: undefined }),
  useChainId: () => 1,
  useEnsName: () => ({ data: undefined }),
}));
vi.mock("../../hooks/useLoginFlow", () => ({ useLoginFlow: () => loginFlow }));
vi.mock("../../hooks/useBreakpoint", () => ({ useBreakpoint: () => true }));
vi.mock("../../hooks/useCustomDisconnect", () => ({ useCustomDisconnect: () => ({ disconnect: vi.fn() }) }));
vi.mock("../../hooks/useCustomization", () => ({ useNavigateToPage: () => vi.fn() }));
vi.mock("../../context/datastoreConnectionContext", () => ({
  useDatastoreConnectionContext: () => ({ disconnect: vi.fn() }),
}));
vi.mock("../../utils/waap", () => ({ WAAP_CONNECTOR_ID: "waap", WAAP_WALLET_URL: "https://waap.test" }));

import { CustomAccountWidget } from "../../components/CustomAccountWidget";

// #4294: a sign-in started from the header showed a disabled "Connecting..." with no way out.
describe("CustomAccountWidget while signing in", () => {
  beforeEach(() => {
    cancelLogin.mockClear();
    loginFlow = { signIn: vi.fn(), cancelLogin, isBusy: false, isLoggingIn: false };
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
