import { inspect } from "util";
import { ethers } from "ethers";
import { SecretsManagerClient, GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";

const CONTRACT_ADDRESS = "0x18494Fecf61d2282c45b8bf481403C1fcb5D94E6";
const CONTRACT_ABI = [
  "function creditsFor(address user) external view returns (uint256)",
  "function requestCredits() external",
];

export type AutoCreditsConfig = {
  privateKey: string;
  rpcUrl: string;
};

export class AutoCreditsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AutoCreditsError";
  }
}

const loadConfigFromEnv = async (): Promise<AutoCreditsConfig> => {
  const requiredVars = ["HUMAN_NETWORK_CLIENT_PRIVATE_KEY", "ETH_RPC_URL"];
  const missingVars = requiredVars.filter((key) => !process.env[key]);
  if (missingVars.length) {
    throw new AutoCreditsError(`Missing environment variable(s): ${missingVars.join(", ")}`);
  }

  return {
    privateKey: process.env.HUMAN_NETWORK_CLIENT_PRIVATE_KEY!,
    rpcUrl: process.env.ETH_RPC_URL!,
  };
};

const loadConfigFromAWS = async (): Promise<AutoCreditsConfig> => {
  const requiredEnvVars = ["PASSPORT_VC_SECRETS_ARN", "ETH_RPC_URL"];
  const missingEnvVars = requiredEnvVars.filter((key) => !process.env[key]);
  if (missingEnvVars.length) {
    throw new AutoCreditsError(`Missing environment variable(s): ${missingEnvVars.join(", ")}`);
  }

  // Fetch VC secrets (HUMAN_NETWORK_CLIENT_PRIVATE_KEY)
  const secretsClient = new SecretsManagerClient();
  const vcSecretsArn = process.env.PASSPORT_VC_SECRETS_ARN!;
  const vcSecretResponse = await secretsClient.send(new GetSecretValueCommand({ SecretId: vcSecretsArn }));
  const vcSecrets = JSON.parse(vcSecretResponse.SecretString || "{}") as Record<string, string>;

  if (!vcSecrets.HUMAN_NETWORK_CLIENT_PRIVATE_KEY) {
    throw new AutoCreditsError("Missing HUMAN_NETWORK_CLIENT_PRIVATE_KEY in VC secrets");
  }

  return {
    privateKey: vcSecrets.HUMAN_NETWORK_CLIENT_PRIVATE_KEY,
    rpcUrl: process.env.ETH_RPC_URL!,
  };
};

export const requestCredits = async (
  config: AutoCreditsConfig
): Promise<{
  previousCredits: bigint;
  newCredits: bigint;
  txHash: string;
}> => {
  const provider = new ethers.JsonRpcProvider(config.rpcUrl);
  const wallet = new ethers.Wallet(config.privateKey, provider);
  const contract = new ethers.Contract(CONTRACT_ADDRESS, CONTRACT_ABI, wallet);

  console.log("Requesting credits for address:", wallet.address);

  const previousCredits = await contract.creditsFor(wallet.address);
  console.log("Credits before request:", previousCredits.toString());

  // Always request credits. The contract enforces a 24-hour cooldown
  // via nextTimeAllowedToIncreaseCredits, so duplicate calls revert safely.
  // Credits on-chain are append-only (never decremented); consumption is
  // tracked off-chain by Human Network, so a threshold check is meaningless.
  const tx = await contract.requestCredits();
  console.log("Transaction hash:", tx.hash);

  const receipt = await tx.wait();
  console.log("Transaction confirmed in block:", receipt.blockNumber);
  console.log("Gas used:", receipt.gasUsed.toString());

  const newCredits = await contract.creditsFor(wallet.address);
  console.log("Credits after request:", newCredits.toString());

  return {
    previousCredits,
    newCredits,
    txHash: tx.hash,
  };
};

// CONFIG_SOURCE picks where the key comes from: "secretsmanager" (the
// default, as the Lambda has always run) or "env" (set by the container job
// entrypoint). PASSPORT_VC_SECRETS_ARN never decides it: a job's environment
// may carry the ARN too, and the job must not read AWS.
export const configFromEnv = (useEnv: boolean): boolean => {
  const source = process.env.CONFIG_SOURCE || "secretsmanager";
  if (source !== "env" && source !== "secretsmanager") {
    throw new AutoCreditsError(`CONFIG_SOURCE must be "env" or "secretsmanager", not "${source}"`);
  }
  return useEnv || source === "env";
};

// The RPC URL carries the provider's API key in its path or query, and may
// carry credentials before the host; log only where it points.
export const redactRpcUrl = (rpcUrl: string): string => {
  try {
    const url = new URL(rpcUrl);
    return `${url.protocol}//${url.host}`;
  } catch {
    return "<unparseable>";
  }
};

// Cuts every URL in the text down to its scheme and host.
export const redactUrls = (text: string): string =>
  text.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>]+/gi, (url) => redactRpcUrl(url));

// ethers puts the request URL in a failed call's message and in nested
// fields (info.requestUrl), so an error is logged only as redacted text.
export const describeError = (error: unknown): string =>
  redactUrls(inspect(error, { depth: 8, breakLength: Infinity }));

// A fresh Cloud Run job instance cannot open outbound connections for its
// first seconds (seen 2026-12-14: every connect timed out, then the retry
// worked). Waits until the RPC answers eth_chainId, before anything is sent.
export const waitForRpc = async (
  rpcUrl: string,
  { attempts = 8, delayMs = 3_000, timeoutMs = 5_000 } = {}
): Promise<void> => {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) {
        return;
      }
      throw new AutoCreditsError(`RPC answered HTTP ${response.status}`);
    } catch (error) {
      if (attempt >= attempts) {
        throw new AutoCreditsError(`RPC unreachable after ${attempts} attempts: ${describeError(error)}`);
      }
      console.log(`RPC not reachable yet (attempt ${attempt} of ${attempts}); retrying in ${delayMs} ms`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
};

const NETWORK_CODES = new Set([
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EAI_AGAIN",
  "TIMEOUT",
  "NETWORK_ERROR",
]);

// True for a failure to reach the RPC. A contract revert (CALL_EXCEPTION, e.g.
// the 24-hour cooldown) is not one, so it is never retried.
export const isNetworkError = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && NETWORK_CODES.has(code);
};

// Runs `run` again when it fails to reach the RPC. Safe because a request
// already mined makes the next one revert on the cooldown, which ends the loop.
export const retryOnNetworkError = async <T>(
  run: () => Promise<T>,
  { attempts = 4, delayMs = 5_000 } = {}
): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= attempts || !isNetworkError(error)) {
        throw error;
      }
      console.log(`RPC connection failed (attempt ${attempt} of ${attempts}); retrying in ${delayMs} ms`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
};

// IMPORTANT: Do NOT wrap this function in try-catch. Errors must bubble up
// so that Lambda fails and triggers the CloudWatch alarm for alerting.
export const runAutoCredits = async (useEnv: boolean = false): Promise<{ statusCode: number; body: string }> => {
  const config = await (configFromEnv(useEnv) ? loadConfigFromEnv() : loadConfigFromAWS());
  console.log("=====Configuration=====");
  console.log("RPC URL:", redactRpcUrl(config.rpcUrl));
  console.log("=======================");

  const result = await requestCredits(config);

  const body = JSON.stringify({
    success: true,
    previousCredits: result.previousCredits.toString(),
    newCredits: result.newCredits.toString(),
    txHash: result.txHash,
  });

  console.log("Result:", body);
  return { statusCode: 200, body };
  // No try-catch: let errors bubble up so Lambda fails and CloudWatch alerts
};

// AWS Lambda handler
export const handler = async (event: any, context: any) => {
  return await runAutoCredits(false);
};
