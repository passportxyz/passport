// Container entrypoint (Cloud Run job). The exit code is the only failure
// signal outside Lambda, so any error must end in a non-zero exit.
import { setDefaultResultOrder } from "node:dns";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { describeError, retryOnNetworkError, runAutoCredits, waitForRpc } from "./index";

// Set here, not in the job's environment, so no manifest entry can send the job to AWS.
process.env.CONFIG_SOURCE = "env";

// Outbound connections from a fresh job container stay slow for a while after
// they start working. Node gives each address 250 ms by default, then fails.
setDefaultAutoSelectFamilyAttemptTimeout(5_000);
setDefaultResultOrder("ipv4first");

// Without the URL, runAutoCredits reports the missing variable itself.
const rpcUrl = process.env.ETH_RPC_URL;
(rpcUrl ? waitForRpc(rpcUrl) : Promise.resolve())
  .then(() => retryOnNetworkError(() => runAutoCredits()))
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Auto credits failed:", describeError(error));
    process.exit(1);
  });
