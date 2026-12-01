import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { getOnboardingMock } from "../../../components/WalletOnboarding/mock";

const setHash = (h: string) => {
  window.location.hash = h;
};

describe("getOnboardingMock under next dev", () => {
  beforeEach(() => vi.stubEnv("NODE_ENV", "development"));
  afterEach(() => {
    setHash("");
    vi.unstubAllEnvs();
  });

  it("returns null with no mock param", () => {
    setHash("#/wallet-onboarding");
    expect(getOnboardingMock()).toBeNull();
  });

  it("parses mock=nice", () => {
    setHash("#/wallet-onboarding?mock=nice");
    expect(getOnboardingMock()).toBe("nice");
  });

  it("parses mock=boost", () => {
    setHash("#/wallet-onboarding?mock=boost");
    expect(getOnboardingMock()).toBe("boost");
  });

  it("ignores unknown mock values", () => {
    setHash("#/wallet-onboarding?mock=whatever");
    expect(getOnboardingMock()).toBeNull();
  });
});

// Review on #3959: ?mock=nice|boost returned fixture scores in every build, because only
// OnboardingFlow checked NODE_ENV. The mock itself is now dev-only.
describe("getOnboardingMock outside next dev", () => {
  afterEach(() => {
    setHash("");
    vi.unstubAllEnvs();
  });

  it.each(["production", "test"])("ignores the param in a %s build", (env) => {
    vi.stubEnv("NODE_ENV", env);
    setHash("#/wallet-onboarding?mock=nice");
    expect(getOnboardingMock()).toBeNull();
  });
});
