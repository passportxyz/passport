// Container entrypoint (Cloud Run job). runSweeper reports failure as a 500
// instead of throwing, so map that to a non-zero exit for the job to fail.
import { runSweeper } from "./index";

runSweeper()
  .then(({ statusCode }) => process.exit(statusCode === 200 ? 0 : 1))
  .catch((error) => {
    console.error("Sweeper failed:", error);
    process.exit(1);
  });
