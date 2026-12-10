import { BaseHumanIdProvider } from "../../HumanID/shared/BaseHumanIdProvider.js";
import { verificationReader } from "../../HumanID/shared/optimismVerification.js";
import { PHONE_CREDENTIAL_TYPE } from "../constants.js";

export class HumanIdPhoneProvider extends BaseHumanIdProvider {
  type = "HolonymPhone";
  sbtFetcher = verificationReader("phone");
  credentialType = PHONE_CREDENTIAL_TYPE;
}
