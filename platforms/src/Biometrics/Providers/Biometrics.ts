import { BaseHumanIdProvider } from "../../HumanID/shared/BaseHumanIdProvider.js";
import { verificationReader } from "../../HumanID/shared/optimismVerification.js";
import { BIOMETRICS_CREDENTIAL_TYPE } from "../constants.js";

export class BiometricsProvider extends BaseHumanIdProvider {
  type = "Biometrics";
  credentialType = BIOMETRICS_CREDENTIAL_TYPE;
  sbtFetcher = verificationReader("biometrics");

  // Inherits all validation logic from BaseHumanIdProvider
}
