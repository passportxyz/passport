// Container entrypoint (Cloud Run job). The exit code is the only failure
// signal outside Lambda, so any error must end in a non-zero exit.
import { runAutoCredits } from "./index";

runAutoCredits()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Auto credits failed:", error);
    process.exit(1);
  });
