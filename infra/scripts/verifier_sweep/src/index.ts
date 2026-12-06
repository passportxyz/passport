import { createChainSweeper, processChainSweeper, ChainSweeperConfig, SweeperError } from "./ChainSweeper";
import { loadConfigFromEnv, loadConfigFromAWS } from "./configLoaders";

const processAllChains = async (
  config: Omit<ChainSweeperConfig, "alchemyChainName" | "feeDestination"> & {
    chainDepositAddresses: Record<string, string>;
  }
): Promise<void> => {
  for (const [alchemyChainName, feeDestination] of Object.entries(config.chainDepositAddresses)) {
    console.log(`Processing chain: ${alchemyChainName}`);
    if (!feeDestination) {
      console.error(`No fee destination address found for chain: ${alchemyChainName}`);
      continue;
    }
    const sweeper = await createChainSweeper({
      ...config,
      alchemyChainName,
      feeDestination,
    });
    await processChainSweeper(sweeper);
    console.log(`Finished processing chain: ${alchemyChainName}`);
  }
};

// CONFIG_SOURCE picks where the secrets come from: "secretsmanager" (the
// default, as the Lambda has always run) or "env" (set by the container job
// entrypoint). SECRETS_ARN never decides it: a job's environment may carry
// the ARN too, and the job must not read AWS.
const configFromEnv = (useEnv: boolean): boolean => {
  const source = process.env.CONFIG_SOURCE || "secretsmanager";
  if (source !== "env" && source !== "secretsmanager") {
    throw new SweeperError(`CONFIG_SOURCE must be "env" or "secretsmanager", not "${source}"`);
  }
  return useEnv || source === "env";
};

// Local/CLI handler that takes a boolean parameter
export const runSweeper = async (useEnv: boolean = false): Promise<{ statusCode: number; body: string }> => {
  try {
    const config = await (configFromEnv(useEnv) ? loadConfigFromEnv() : loadConfigFromAWS());
    console.log(
      "=====Environment=====\n",
      JSON.stringify(
        { ...config, privateKey: "<hidden>", alchemyApiKey: "<hidden>", thresholdWei: config.thresholdWei.toString() },
        null,
        2
      ),
      "\n===================="
    );
    await processAllChains(config);
    return { statusCode: 200, body: "Processing complete" };
  } catch (error) {
    console.error("Execution failed:", error instanceof SweeperError ? error.message : error);
    return { statusCode: 500, body: "Error processing chains" };
  }
};

// AWS Lambda handler - always uses AWS Secrets Manager
exports.handler = async (event: any, context: any) => {
  return await runSweeper(false); // Always use AWS config in Lambda
};
