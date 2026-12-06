import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { FetchRequest } from "ethers";
import { AutoCreditsError, configFromEnv, describeError, redactRpcUrl, redactUrls } from "./index";

const SECRETS = ["SECRETKEY", "QSECRET", "hunter2"];
const assertNoSecrets = (text: string) => {
  for (const secret of SECRETS) {
    assert.ok(!text.includes(secret), `"${secret}" leaked into: ${text}`);
  }
};

describe("configFromEnv", () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.CONFIG_SOURCE;
    delete process.env.CONFIG_SOURCE;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.CONFIG_SOURCE;
    else process.env.CONFIG_SOURCE = saved;
  });

  it("reads Secrets Manager by default, as the Lambda does", () => {
    assert.equal(configFromEnv(false), false);
  });

  it("reads the environment when the caller asks for it", () => {
    assert.equal(configFromEnv(true), true);
  });

  it("reads the environment when CONFIG_SOURCE is env, even with the ARN set", () => {
    process.env.CONFIG_SOURCE = "env";
    process.env.PASSPORT_VC_SECRETS_ARN = "arn:aws:secretsmanager:us-west-2:0:secret:x";
    try {
      assert.equal(configFromEnv(false), true);
    } finally {
      delete process.env.PASSPORT_VC_SECRETS_ARN;
    }
  });

  it("reads Secrets Manager when CONFIG_SOURCE is secretsmanager", () => {
    process.env.CONFIG_SOURCE = "secretsmanager";
    assert.equal(configFromEnv(false), false);
  });

  it("rejects an unknown CONFIG_SOURCE", () => {
    process.env.CONFIG_SOURCE = "aws";
    assert.throws(() => configFromEnv(false), AutoCreditsError);
  });
});

describe("redaction", () => {
  it("keeps only the scheme and host of an RPC URL", () => {
    assert.equal(
      redactRpcUrl("https://user:hunter2@eth-mainnet.g.alchemy.com:8443/v2/SECRETKEY?apikey=QSECRET#x"),
      "https://eth-mainnet.g.alchemy.com:8443"
    );
  });

  it("does not echo a URL it cannot parse", () => {
    assert.equal(redactRpcUrl("http://[SECRETKEY"), "<unparseable>");
  });

  it("redacts every URL in a text", () => {
    const text = redactUrls(
      'failed (info={ "requestUrl": "https://eth.example/v2/SECRETKEY" }) via wss://ws.example/QSECRET then'
    );
    assert.equal(text, 'failed (info={ "requestUrl": "https://eth.example" }) via wss://ws.example then');
  });

  it("redacts the request URL from a real ethers server error", async () => {
    const server = createServer((_req, res) => {
      res.statusCode = 500;
      res.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const response = await new FetchRequest(
        `http://user:hunter2@127.0.0.1:${port}/v2/SECRETKEY?apikey=QSECRET`
      ).send();
      const error = (() => {
        try {
          response.assertOk();
        } catch (e) {
          return e;
        }
        assert.fail("assertOk did not throw");
      })();
      // The unredacted error does carry the key, so this test can see a leak.
      assert.ok(String((error as Error).message).includes("SECRETKEY"));
      const logged = describeError(error);
      assertNoSecrets(logged);
      assert.ok(logged.includes(`http://127.0.0.1:${port}`));
    } finally {
      server.close();
    }
  });
});
