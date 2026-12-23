// ----- Types
import { ProviderExternalVerificationError, type Provider, type ProviderOptions } from "../../types.js";
import type { RequestPayload, VerifiedPayload } from "@gitcoin/passport-types";

// ----- Credential verification
import { getRPCProvider } from "../../utils/signer.js";

// ENS Labs public resolvers on mainnet, from ens-app-v3 src/constants/resolverAddressData.ts.
// New names use ENS's latest resolver, so add each new one ENS deploys.
const ENS_PUBLIC_RESOLVERS = [
  "0xf29100983e058b709f3d539b0c765937b804ac15",
  "0x231b0ee14048e9dccd1d247744d114a4eb5e8e63",
  "0x4976fb03c32e5b8cfe2b6ccb31c09ba78ebaba41",
  "0xdaaf96c344f63131acadd0ea35170e7892d3dfba",
  "0x226159d592e2b063810a10ebf6dcbada94ed68b8",
  "0x5ffc014343cd971b7eb70732021e26c35b744cc4",
  "0x1da022710df5002339274aadee8d58218e9d6ab5",
];

const RPC_URL = process.env.RPC_URL;

// Export a Ens Provider to carry out Ens name check and return a record object
export class EnsProvider implements Provider {
  // Give the provider a type so that we can select it with a payload
  type = "Ens";
  // Options can be set here and/or via the constructor
  _options = {};

  // construct the provider instance with supplied options
  constructor(options: ProviderOptions = {}) {
    this._options = { ...this._options, ...options };
  }

  // Verify that the address defined in the payload has an ENS reverse lookup registered
  async verify(payload: RequestPayload): Promise<VerifiedPayload> {
    const errors = [];
    let valid = false,
      reportedName: string,
      record = undefined;

    try {
      const provider = getRPCProvider(RPC_URL);
      reportedName = await provider.lookupAddress(payload.address);

      if (reportedName) {
        const resolver = await provider.getResolver(reportedName);
        if (ENS_PUBLIC_RESOLVERS.includes(resolver?.address?.toLowerCase())) {
          valid = true;
          record = {
            ens: reportedName,
          };
        } else {
          errors.push(
            "Apologies! Your primary ENS name uses an alternative resolver and is not eligible for the ENS stamp."
          );
        }
      } else {
        errors.push("Primary ENS name was not found for given address.");
      }

      return {
        valid,
        errors,
        record,
      };
    } catch (e: unknown) {
      throw new ProviderExternalVerificationError(`Error verifying ENS name: ${String(e)}`);
    }
  }
}
