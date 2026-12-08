import React from "react";
import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";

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

  // #4306: leaving onboarding replaces it in history, so browser Back doesn't reopen it.
  it("can replace the current page in history", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={["/", "/wallet-onboarding"]} initialIndex={1}>
        {children}
      </MemoryRouter>
    );
    const { result } = renderHook(
      () => ({ navigateToPage: useNavigateToPage(), navigate: useNavigate(), location: useLocation() }),
      { wrapper }
    );

    act(() => result.current.navigateToPage("dashboard", { replace: true }));
    expect(result.current.location.pathname).toBe("/dashboard");

    act(() => result.current.navigate(-1));
    expect(result.current.location.pathname).toBe("/");
  });

  it("goes home with the partner key", () => {
    const { result } = renderOutsideRoutes("/lido_csm/dashboard");

    act(() => result.current.navigateToPage("home"));

    expect(result.current.location.pathname).toBe("/lido_csm/");
  });
});
