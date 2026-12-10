import React from "react";
import { PlatformOptions } from "../types.js";
import { BaseHumanIDPlatform } from "../HumanID/shared/BaseHumanIDPlatform.js";
import { verificationReader } from "../HumanID/shared/optimismVerification.js";
import { PHONE_CREDENTIAL_TYPE } from "./constants.js";

export class HumanIdPhonePlatform extends BaseHumanIDPlatform {
  platformId = "HumanIdPhone";
  path = "HumanIdPhone";
  credentialType = PHONE_CREDENTIAL_TYPE;
  sbtFetcher = verificationReader("phone");

  constructor(options: PlatformOptions) {
    super(options);

    this.banner = {
      heading: "To add the Human ID Phone Stamp to your Passport...",
      content: React.createElement(
        "div",
        {},
        "Connect your wallet and verify your phone number privately through Human ID"
      ),
      cta: {
        label: "Learn more",
        url: "https://human.tech",
      },
    };
  }
}
