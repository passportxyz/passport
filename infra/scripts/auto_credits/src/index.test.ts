import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { FetchRequest } from "ethers";
import {
  AutoCreditsError,
  configFromEnv,
  describeError,
  redactRpcUrl,
  redactUrls,
  retryOnNetworkError,
  waitForRpc,
} from "./index";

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

describe("waitForRpc", () => {
  const serve = async (statuses: number[]) => {
    let calls = 0;
    const server = createServer((_request, response) => {
      const status = statuses[Math.min(calls, statuses.length - 1)];
      calls++;
      response.writeHead(status, { "content-type": "application/json" });
      response.end('{"jsonrpc":"2.0","id":1,"result":"0x1"}');
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return { url: `http://127.0.0.1:${port}/v2/SECRETKEY`, calls: () => calls, close: () => server.close() };
  };

  it("returns once the RPC answers, after earlier failures", async () => {
    const rpc = await serve([503, 503, 200]);
    try {
      await waitForRpc(rpc.url, { attempts: 5, delayMs: 1, timeoutMs: 1_000 });
      assert.equal(rpc.calls(), 3);
    } finally {
      rpc.close();
    }
  });

  it("gives up after the last attempt without logging the URL's key", async () => {
    await assert.rejects(
      waitForRpc("http://127.0.0.1:9/v2/SECRETKEY", { attempts: 2, delayMs: 1, timeoutMs: 500 }),
      (error) => {
        assert.ok(error instanceof AutoCreditsError);
        assert.match(error.message, /after 2 attempts/);
        assertNoSecrets(error.message);
        return true;
      }
    );
  });
});

describe("retryOnNetworkError", () => {
  const fail = (code: string) => Object.assign(new Error(code), { code });

  it("retries a network failure, then returns the result", async () => {
    let calls = 0;
    const result = await retryOnNetworkError(
      async () => {
        calls++;
        if (calls < 3) throw fail(calls === 1 ? "ETIMEDOUT" : "TIMEOUT");
        return "done";
      },
      { attempts: 4, delayMs: 1 }
    );
    assert.equal(result, "done");
    assert.equal(calls, 3);
  });

  it("does not retry a contract revert such as the cooldown", async () => {
    let calls = 0;
    await assert.rejects(
      retryOnNetworkError(
        async () => {
          calls++;
          throw fail("CALL_EXCEPTION");
        },
        { attempts: 4, delayMs: 1 }
      ),
      /CALL_EXCEPTION/
    );
    assert.equal(calls, 1);
  });

  it("gives up after the last attempt", async () => {
    let calls = 0;
    await assert.rejects(
      retryOnNetworkError(
        async () => {
          calls++;
          throw fail("ECONNRESET");
        },
        { attempts: 3, delayMs: 1 }
      ),
      /ECONNRESET/
    );
    assert.equal(calls, 3);
  });
});
