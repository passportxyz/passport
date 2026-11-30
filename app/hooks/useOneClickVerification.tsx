import { PROVIDER_ID, StampPatch, ValidResponseBody } from "@gitcoin/passport-types";
import { useContext, useMemo } from "react";
import { fetchPossibleEVMStamps } from "../signer/utils";
import { IAM_SIGNATURE_TYPE, iamUrl } from "../config/stamp_config";
import { fetchVerifiableCredential } from "../utils/credentials";
import { CeramicContext } from "../context/ceramicContext";
import { useAtom } from "jotai";
import { mutableUserVerificationAtom } from "../context/userState";
import { datadogLogs } from "@datadog/browser-logs";
import { useMessage } from "./useMessage";

export const useOneClickVerification = () => {
  const [verificationState, setUserVerificationState] = useAtom(mutableUserVerificationAtom);

  const { passport, allPlatforms, handlePatchStamps } = useContext(CeramicContext);
  const { success } = useMessage();

  const initiateVerification = async function (address: string, dbAccessToken: string): Promise<boolean> {
    datadogLogs.logger.info("Initiating one click verification", { address });

    setUserVerificationState({
      loading: true,
      success: false,
    });

    try {
      const possiblePlatforms = await fetchPossibleEVMStamps(address, allPlatforms, passport, true);

      if (possiblePlatforms.length === 0) {
        setUserVerificationState({
          success: true,
          loading: false,
        });
        // Nothing to do
        return true;
      }

      const validatedProviderIds = possiblePlatforms
        .map((platform) =>
          platform.platformProps.platFormGroupSpec.map((group) => group.providers.map((provider) => provider.name))
        )
        .flat(2);

      const credentialResponse = await fetchVerifiableCredential(
        iamUrl,
        {
          type: "EVMBulkVerify",
          types: validatedProviderIds,
          version: "0.0.0",
          address: address || "",
          proofs: {},
          signatureType: IAM_SIGNATURE_TYPE,
        },
        dbAccessToken
      );

      // Should be able to assume that all stamps should be patched
      const validCredentials =
        credentialResponse.credentials?.filter((cred: any): cred is ValidResponseBody => !cred.error) || [];

      const stampPatches: StampPatch[] = validatedProviderIds
        .map((provider: PROVIDER_ID) => {
          const { credential } =
            validCredentials.find((cred) => cred.credential.credentialSubject.provider === provider) || {};
          if (credential) return { provider, credential };
          else if (!validatedProviderIds.includes(provider)) return { provider };
          else return null;
        })
        .filter((patch): patch is StampPatch => patch !== null);

      if (stampPatches.length === 0) throw new Error("Passport did not issue any stamps to save");

      await handlePatchStamps(stampPatches);

      setUserVerificationState({
        loading: false,
        success: true,
      });

      success({
        title: "Success!",
        message: "Your stamps are verified!",
      });

      datadogLogs.logger.info("Successfully completed one click verification", { address });
      return true;
    } catch (error) {
      console.error("Error when attempting one-click verification", error);
      setUserVerificationState({
        loading: false,
        success: false,
        error: String(error),
      });
      datadogLogs.logger.error("Error when attempting on click verification", { address, error: String(error) });
      return false;
    }
  };

  const verificationComplete = useMemo(() => {
    return verificationState.error || verificationState.success;
  }, [verificationState.error, verificationState.success]);

  return { initiateVerification, verificationState, verificationComplete };
};
