import React from "react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const get = vi.fn();
let dbAccessToken: string | undefined = "session-token";
// The page's partner scorer, as the dashboard reads it (customization.scorer.id).
let scorerId: number | undefined;

vi.mock("axios", () => ({ default: { get: (...args: unknown[]) => get(...args) } }));
vi.mock("../../config/stamp_config", () => ({ CERAMIC_CACHE_ENDPOINT: "https://scorer.test/ceramic-cache" }));
vi.mock("../../context/datastoreConnectionContext", () => ({
  useDatastoreConnectionContext: () => ({ dbAccessToken }),
}));
vi.mock("../../hooks/useCustomization", () => ({
  useCustomization: () => ({ scorer: scorerId === undefined ? undefined : { id: scorerId } }),
}));

import { useLinkedWalletScores } from "../../hooks/useLinkedWalletScores";

const A = "0xAaaa000000000000000000000000000000000001";
const B = "0xBbbb000000000000000000000000000000000002";

const render = (addresses: string[]) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useLinkedWalletScores(addresses), { wrapper });
};

describe("useLinkedWalletScores", () => {
  beforeEach(() => {
    get.mockReset();
    dbAccessToken = "session-token";
    scorerId = undefined;
  });

  // One request per wallet, like the WaaP panel, until the scorer's group scoring is on.
  it("asks the scorer once per linked wallet with the user's session", async () => {
    get.mockResolvedValue({ data: { score: "0", stamps: {} } });

    const { result } = render([A, B]);

    await waitFor(() => expect(result.current.every((w) => w.data)).toBe(true));
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledWith(`https://scorer.test/ceramic-cache/score/${A}`, {
      headers: { Authorization: "Bearer session-token" },
    });
    expect(get).toHaveBeenCalledWith(`https://scorer.test/ceramic-cache/score/${B}`, expect.anything());
  });

  it("shows the wallet's own score, points and the stamps that count", async () => {
    get.mockResolvedValue({
      data: {
        score: "23.45678",
        points_data: { total_points: 250 },
        stamps: {
          Google: { score: "0.52500", dedup: false, expiration_date: "2026-12-04T10:00:00Z" },
          Github: { score: "0.00000", dedup: true }, // counted on another wallet
          Discord: { score: "0.00000", dedup: false }, // expired or zero weight
          Linkedin: { score: "1.20000", dedup: false },
        },
      },
    });

    const { result } = render([A]);

    await waitFor(() =>
      expect(result.current[0].data).toEqual({
        score: "23.4",
        points: "250",
        creds: "2",
        stamps: [
          { provider: "Google", points: "0.5", expires: "2026-12-04T10:00:00Z" },
          { provider: "Linkedin", points: "1.2", expires: null },
        ],
      })
    );
  });

  // #4334: 19.96 showed as "20", which reads as passing a threshold of 20.
  it.each([
    ["19.96", "19.9"],
    ["19.99999", "19.9"],
    ["20.00000", "20"],
    ["2.3", "2.3"],
    ["0.29999", "0.2"],
  ])("never rounds a score up: %s shows as %s", async (score, shown) => {
    get.mockResolvedValue({ data: { score, stamps: {} } });

    const { result } = render([A]);

    await waitFor(() => expect(result.current[0].data?.score).toBe(shown));
  });

  // #4334: the dashboard scores with the page's partner scorer; the cards must use the same one.
  it("scores with the page's partner scorer, like the dashboard", async () => {
    scorerId = 335;
    get.mockResolvedValue({ data: { score: "1", stamps: {} } });

    const { result } = render([A]);

    await waitFor(() => expect(result.current[0].data).toBeDefined());
    expect(get).toHaveBeenCalledWith(
      `https://scorer.test/ceramic-cache/score/${A}?alternate_scorer_id=335`,
      expect.anything()
    );
  });

  // Review on #3959: an unknown score showed as 0, which reads as a real, low score.
  it("shows - for a wallet whose score isn't known yet", async () => {
    get.mockResolvedValue({ data: { score: null, stamps: null } });

    const { result } = render([A]);

    await waitFor(() => expect(result.current[0].data).toEqual({ score: "-", points: "-", creds: "-", stamps: [] }));
  });

  it("shows - for points the response leaves out, and keeps the known score", async () => {
    get.mockResolvedValue({ data: { score: "12.34", stamps: {} } });

    const { result } = render([A]);

    await waitFor(() => expect(result.current[0].data).toEqual({ score: "12.3", points: "-", creds: "0", stamps: [] }));
  });

  it.each([
    ["status ERROR (legacy format)", { score: "0", status: "ERROR", stamps: null }],
    ["an error message (v2 format)", { score: "0", error: "Unable to score", stamps: null }],
  ])("shows - when scoring failed: %s", async (_label, data) => {
    get.mockResolvedValue({ data });

    const { result } = render([A]);

    await waitFor(() => expect(result.current[0].data).toEqual({ score: "-", points: "-", creds: "-", stamps: [] }));
  });

  it("reports a failed request instead of zeros", async () => {
    get.mockRejectedValue(new Error("500"));

    const { result } = render([A]);

    // The hook retries once (about a second) before reporting the failure.
    await waitFor(() => expect(result.current[0].isError).toBe(true), { timeout: 4000 });
    expect(result.current[0].data).toBeUndefined();
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("waits for the Passport session before asking", () => {
    dbAccessToken = undefined;

    render([A]);

    expect(get).not.toHaveBeenCalled();
  });
});
