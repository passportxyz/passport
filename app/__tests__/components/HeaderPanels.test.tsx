import React from "react";
import { vi, describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("wagmi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("wagmi")>()),
  useAccount: () => ({
    address: "0x1234567890123456789012345678901234567890",
    isConnected: true,
    connector: { id: "waap", name: "human.tech Wallet Protocol", icon: "/assets/humanTechIcon.svg" },
  }),
  useChainId: () => 1,
  useEnsName: () => ({ data: undefined }),
}));
vi.mock("../../hooks/useLoginFlow", () => ({
  useLoginFlow: () => ({ signIn: vi.fn(), cancelLogin: vi.fn(), isBusy: false, isLoggingIn: false }),
}));
vi.mock("../../hooks/useBreakpoint", () => ({ useBreakpoint: () => true }));
vi.mock("../../hooks/useCustomDisconnect", () => ({ useCustomDisconnect: () => ({ disconnect: vi.fn() }) }));
vi.mock("../../hooks/useCustomization", () => ({ useNavigateToPage: () => vi.fn() }));
vi.mock("../../context/datastoreConnectionContext", () => ({
  useDatastoreConnectionContext: () => ({
    disconnect: vi.fn(),
    dbAccessTokenStatus: "connected",
    userAddress: "0x1234567890123456789012345678901234567890",
  }),
}));
vi.mock("../../hooks/useNotifications", () => ({
  useNotifications: () => ({ notifications: [] }),
  useDeleteAllNotifications: () => ({ mutate: vi.fn() }),
}));

import { CustomAccountWidget } from "../../components/CustomAccountWidget";
import { Notifications } from "../../components/Notifications";

// #4298: opening the account menu left the notifications panel open underneath.
describe("header panels", () => {
  const accountButton = () =>
    screen.getAllByRole("button").find((b) => b.getAttribute("aria-haspopup") === "menu") as HTMLElement;

  const renderHeader = () =>
    render(
      <div>
        <Notifications setShowSidebar={vi.fn()} />
        <CustomAccountWidget />
      </div>
    );

  it("closes notifications when the account menu opens", async () => {
    renderHeader();
    await userEvent.click(screen.getByTestId("notification-bell"));
    expect(screen.getByText("Notifications")).toBeTruthy();

    await userEvent.click(accountButton());

    expect(screen.queryByText("Notifications")).toBeNull();
  });

  it("closes the account menu when notifications open", async () => {
    renderHeader();
    await userEvent.click(accountButton());
    expect(accountButton().getAttribute("aria-expanded")).toBe("true");

    await userEvent.click(screen.getByTestId("notification-bell"));

    expect(accountButton().getAttribute("aria-expanded")).toBe("false");
  });
});
