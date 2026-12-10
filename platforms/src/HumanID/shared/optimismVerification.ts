import { getOptimismVerification, InvalidHumanIdAttestationError } from "@holonym-foundation/human-id-sdk";
import { ProviderBackendError } from "../../types.js";

export function verificationReader(type: Parameters<typeof getOptimismVerification>[0]) {
  return async (address: string) => {
    try {
      return await getOptimismVerification(type, address as `0x${string}`);
    } catch (error) {
      if (error instanceof InvalidHumanIdAttestationError) return null;
      throw new ProviderBackendError(`Human ID lookup failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
}
