import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useOnboardingScore } from "../../../components/WalletOnboarding/mock";
import { ScorerContext, ScorerContextState } from "../../../context/scorerContext";

const setHash = (h: string) => {
  window.location.hash = h;
};

const wrapperWithValue = (value: unknown) => {
  const providerValue = value as unknown as ScorerContextState;
  return ({ children }: { children: React.ReactNode }) => (
    <ScorerContext.Provider value={providerValue}>{children}</ScorerContext.Provider>
  );
};

describe("useOnboardingScore", () => {
  // The mock overrides only work under next dev (review on #3959).
  beforeEach(() => vi.stubEnv("NODE_ENV", "development"));
  afterEach(() => {
    setHash("");
    vi.unstubAllEnvs();
  });

  it("returns the real score in a production build, even with ?mock=nice", () => {
    vi.stubEnv("NODE_ENV", "production");
    setHash("#/wallet-onboarding?mock=nice");

    const { result } = renderHook(() => useOnboardingScore(), {
      wrapper: wrapperWithValue({
        rawScore: 1,
        threshold: 99,
        scoreState: { status: "success" },
      }),
    });

    expect(result.current).toEqual({ rawScore: 1, threshold: 99, loading: false, failed: false });
  });

  it("returns the 'nice' mock override regardless of provider values", () => {
    setHash("#/wallet-onboarding?mock=nice");

    const { result } = renderHook(() => useOnboardingScore(), {
      wrapper: wrapperWithValue({
        rawScore: 1,
        threshold: 99,
        scoreState: { status: "success" },
      }),
    });

    expect(result.current).toEqual({ rawScore: 23, threshold: 20, loading: false, failed: false });
  });

  it("returns the 'boost' mock override regardless of provider values", () => {
    setHash("#/wallet-onboarding?mock=boost");

    const { result } = renderHook(() => useOnboardingScore(), {
      wrapper: wrapperWithValue({
        rawScore: 1,
        threshold: 99,
        scoreState: { status: "success" },
      }),
    });

    expect(result.current).toEqual({ rawScore: 5, threshold: 20, loading: false, failed: false });
  });

  it("falls back to context values with loading false on success", () => {
    setHash("");

    const { result } = renderHook(() => useOnboardingScore(), {
      wrapper: wrapperWithValue({
        rawScore: 12,
        threshold: 20,
        scoreState: { status: "success" },
      }),
    });

    expect(result.current).toEqual({ rawScore: 12, threshold: 20, loading: false, failed: false });
  });

  it("reports loading true when scoreState status is 'loading'", () => {
    setHash("");

    const { result } = renderHook(() => useOnboardingScore(), {
      wrapper: wrapperWithValue({
        rawScore: 12,
        threshold: 20,
        scoreState: { status: "loading" },
      }),
    });

    expect(result.current.loading).toBe(true);
  });

  it("reports a failed score, not loading, when scoreState status is 'error'", () => {
    setHash("");

    const { result } = renderHook(() => useOnboardingScore(), {
      wrapper: wrapperWithValue({
        rawScore: 0,
        threshold: 0,
        scoreState: { status: "error", error: "Request failed" },
      }),
    });

    expect(result.current).toEqual({ rawScore: 0, threshold: 0, loading: false, failed: true });
  });

  it("reports loading true when scoreState status is 'initial'", () => {
    setHash("");

    const { result } = renderHook(() => useOnboardingScore(), {
      wrapper: wrapperWithValue({
        rawScore: 12,
        threshold: 20,
        scoreState: { status: "initial" },
      }),
    });

    expect(result.current.loading).toBe(true);
  });
});
