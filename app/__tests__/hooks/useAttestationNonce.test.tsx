import { vi, describe, it, expect, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const failure = vi.fn();

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: "0x1234567890123456789012345678901234567890" }),
  useReadContract: () => ({ data: undefined, isLoading: false, isError: true, error: new Error("rpc"), queryKey: [] }),
  usePublicClient: vi.fn(),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  useWriteContract: () => ({ writeContractAsync: vi.fn() }),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("../../hooks/useMessage", () => ({ useMessage: () => ({ failure, success: vi.fn() }) }));
vi.mock("../../hooks/useOnChainData", () => ({ useOnChainData: () => ({}) }));
vi.mock("../../utils/helpers", () => ({ cleanAndParseAbi: () => [] }));

import { useAttestationNonce } from "../../hooks/useIssueAttestation";

const chain = (id: string) =>
  ({ id, attestationProvider: { verifierAddress: () => "0xverifier", verifierAbi: () => [] } }) as any;

// #4297: Go Onchain showed two identical "Failed reading attestation nonce" toasts, one per chain.
describe("useAttestationNonce", () => {
  beforeEach(() => failure.mockReset());

  it("reports a failed nonce read with one shared toast id, so several chains show it once", () => {
    renderHook(() => useAttestationNonce({ chain: chain("0xa") }));
    renderHook(() => useAttestationNonce({ chain: chain("0xe708") }));

    expect(failure).toHaveBeenCalledTimes(2);
    const ids = failure.mock.calls.map(([message]) => message.id);
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBe(ids[0]);
  });
});
