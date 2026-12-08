import React from "react";
import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";

import { useNavigateToPage } from "../../hooks/useCustomization";

// #4330: LoginFlowProvider wraps the routes, so it has no route params. Navigating after sign-in
// from there must still keep the partner key that's in the URL.
const renderOutsideRoutes = (path: string) => {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
  );
  return renderHook(() => ({ navigateToPage: useNavigateToPage(), location: useLocation() }), { wrapper });
};

describe("useNavigateToPage outside the routes", () => {
  it.each([
    ["/lido_csm/", "/lido_csm/dashboard"],
    ["/lido_csm", "/lido_csm/dashboard"],
    ["/lido_csm/wallet-onboarding", "/lido_csm/dashboard"],
    ["/dashboard/lido_csm", "/lido_csm/dashboard"],
  ])("keeps the partner key from %s", (from, to) => {
    const { result } = renderOutsideRoutes(from);

    act(() => result.current.navigateToPage("dashboard"));

    expect(result.current.location.pathname).toBe(to);
  });

  it.each(["/", "/dashboard", "/wallet-onboarding", "/linked-wallets", "/welcome", "/privacy", "/none/"])(
    "uses the default dashboard from %s",
    (from) => {
      const { result } = renderOutsideRoutes(from);

      act(() => result.current.navigateToPage("dashboard"));

      expect(result.current.location.pathname).toBe("/dashboard");
    }
  );

  it("goes home with the partner key", () => {
    const { result } = renderOutsideRoutes("/lido_csm/dashboard");

    act(() => result.current.navigateToPage("home"));

    expect(result.current.location.pathname).toBe("/lido_csm/");
  });
});
