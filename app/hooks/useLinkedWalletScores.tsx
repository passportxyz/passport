import axios from "axios";
import { useQueries } from "@tanstack/react-query";
import { CERAMIC_CACHE_ENDPOINT } from "../config/stamp_config";
import { useDatastoreConnectionContext } from "../context/datastoreConnectionContext";
import { useCustomization } from "./useCustomization";

/** A stamp that adds to this wallet's score. */
export type CountingStamp = { provider: string; points: string; expires: string | null };
export type LinkedWalletScore = { score: string; points: string; creds: string; stamps: CountingStamp[] };

// The fields of the scorer's /ceramic-cache/score response read here.
type ScoreResponse = {
  score: string | null;
  stamps?: Record<string, { score: string; dedup: boolean; expiration_date?: string | null }> | null;
  points_data?: { total_points: number } | null;
  // Scoring failed: `status` in the legacy format, `error` in v2 (as scorerContext reads them).
  status?: string | null;
  error?: string | null;
};

/** Shown for a value that isn't known, as PassportWalletLinking does for a failed request. */
const UNKNOWN = "-";

const oneDecimal = (value: string | number) => String(Number(Number(value).toFixed(1)));

// A score is never rounded up, or 19.96 would show as "20" and read as passing a threshold of 20
// (#4334). The small allowance keeps float error from turning 2.3 into 2.2.
const scoreOneDecimal = (value: string | number) => String(Math.floor(Number(value) * 10 + 1e-9) / 10);

// One wallet's own score, as on its own Passport. A value that isn't known shows as "-", never
// as 0, which would read as a real, low score (review on #3959).
const toLinkedWalletScore = ({ score, stamps, points_data, status, error }: ScoreResponse): LinkedWalletScore => {
  if (status === "ERROR" || error || score === null || score === undefined) {
    return { score: UNKNOWN, points: UNKNOWN, creds: UNKNOWN, stamps: [] };
  }
  // Stamps that add to the score: a stamp counted on another wallet comes back deduplicated at 0.
  const counting = Object.entries(stamps ?? {})
    .filter(([, stamp]) => !stamp.dedup && Number(stamp.score) > 0)
    .map(([provider, stamp]) => ({
      provider,
      points: oneDecimal(stamp.score),
      expires: stamp.expiration_date ?? null,
    }));
  return {
    score: scoreOneDecimal(score),
    points: points_data ? String(points_data.total_points) : UNKNOWN,
    creds: String(counting.length),
    stamps: counting,
  };
};

const STALE_MS = 5 * 60 * 1000;

// Each linked wallet's score, one request per wallet (as the WaaP app does) until the scorer's group
// scoring is on (holonym-foundation/internal-docs#3587); then one call for the WaaP address returns
// every wallet's share. This endpoint scores each address on its own, so it keeps working then too.
// Returns a score per lowercased address once it has loaded; nothing while loading or on failure.
export const useLinkedWalletScores = (addresses: string[]) => {
  const { dbAccessToken } = useDatastoreConnectionContext();
  // The page's partner scorer, as the dashboard uses it (scorerContext), so a card and the
  // dashboard never disagree about the same wallet (#4334).
  const scorerId = useCustomization().scorer?.id;
  const scorerQuery = scorerId ? `?alternate_scorer_id=${scorerId}` : "";

  const results = useQueries({
    queries: addresses.map((address) => ({
      queryKey: ["linked-wallet-score", address.toLowerCase(), scorerId ?? null],
      enabled: !!dbAccessToken,
      staleTime: STALE_MS,
      retry: 1,
      queryFn: async () => {
        const { data } = await axios.get<ScoreResponse>(`${CERAMIC_CACHE_ENDPOINT}/score/${address}${scorerQuery}`, {
          headers: { Authorization: `Bearer ${dbAccessToken}` },
        });
        return toLinkedWalletScore(data);
      },
    })),
  });

  return addresses.map((address, i) => ({
    address,
    data: results[i]?.data as LinkedWalletScore | undefined,
    isLoading: !!results[i]?.isLoading,
    isError: !!results[i]?.isError,
  }));
};
