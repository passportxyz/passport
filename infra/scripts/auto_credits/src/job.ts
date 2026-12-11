// Container entrypoint (Cloud Run job). The exit code is the only failure
// signal outside Lambda, so any error must end in a non-zero exit.
import { describeError, runAutoCredits } from "./index";

// Set here, not in the job's environment, so no manifest entry can send the job to AWS.
process.env.CONFIG_SOURCE = "env";

runAutoCredits()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Auto credits failed:", describeError(error));
    process.exit(1);
  });
