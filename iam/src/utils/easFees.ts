import axios from "axios";
import { parseEther } from "ethers";
import { PassportCache } from "@gitcoin/passport-platforms";
import { logger } from "./logger.js";
import { serverUtils } from "./identityHelper.js";

const { ApiError } = serverUtils;

const FIVE_MINUTES = 1000 * 60 * 5;
const PRICE_REQUEST_TIMEOUT_MS = 5000;
const ALCHEMY_PRICES_BY_SYMBOL_URL = "https://api.g.alchemy.com/prices/v1/tokens/by-symbol";

type AlchemyPricesBySymbolResponse = {
  data?: {
    symbol?: string;
    prices?: { currency?: string; value?: string; lastUpdatedAt?: string }[];
    error?: string | null;
  }[];
};

export async function fetchEthUsdPriceFromAlchemy(): Promise<number> {
  const apiKey = process.env.ALCHEMY_API_KEY;
  if (!apiKey) throw new Error("ALCHEMY_API_KEY is not configured");

  const response = await axios.get<AlchemyPricesBySymbolResponse>(ALCHEMY_PRICES_BY_SYMBOL_URL, {
    params: { symbols: "ETH" },
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    timeout: PRICE_REQUEST_TIMEOUT_MS,
  });

  const entry = response.data?.data?.find((item) => item?.symbol?.toUpperCase() === "ETH");
  if (!entry) throw new Error("No ETH entry in Alchemy response");
  if (entry.error) throw new Error(`Alchemy returned an error for ETH: ${entry.error}`);

  const usd = entry.prices?.find((price) => price?.currency?.toUpperCase() === "USD");
  const value = Number(usd?.value);
  if (!usd?.value || !Number.isFinite(value) || value <= 0) {
    throw new Error("No valid ETH/USD price in Alchemy response");
  }
  return value;
}

// Never log the raw axios error: its config carries the Authorization header
function describeError(e: unknown): string {
  if (axios.isAxiosError(e)) {
    return e.response ? `HTTP ${e.response.status}` : `${e.code ?? "request failed"}: ${e.message}`;
  }
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return String(e);
}

class EthPriceLoader {
  cachePeriod = FIVE_MINUTES;
  cache: PassportCache = new PassportCache();

  async init(): Promise<void> {
    await this.cache.init();
  }

  async getPrice(): Promise<number> {
    if ((await this.#needsUpdate()) || (await this.cache.get("ethPrice")) === null) {
      await this.#requestCurrentPrice();
    }
    // Read from the cache rather than the fetch result, so that a failed fetch
    // falls back to the last cached (somewhat outdated) price
    const cached = await this.cache.get("ethPrice");
    return cached === null ? NaN : Number(cached);
  }

  async #needsUpdate(): Promise<boolean> {
    const lastUpdate = await this.cache.get("ethPriceLastUpdate");
    const lastUpdateTimestamp = Date.now() - Number(lastUpdate || Date.now());
    return lastUpdateTimestamp > this.cachePeriod;
  }

  async #requestCurrentPrice(): Promise<void> {
    let price: number;
    try {
      price = await fetchEthUsdPriceFromAlchemy();
    } catch (e) {
      logger.error(`ETH PRICE ERROR: Failed to get ETH price, ${describeError(e)}`);
      return;
    }

    try {
      await this.cache.set("ethPrice", price.toString());
      await this.cache.set("ethPriceLastUpdate", Date.now().toString());
    } catch (e) {
      let message = "Failed to cache ETH price";
      if (e instanceof Error) message += `, ${e.name}: ${e.message}`;
      logger.error(`REDIS CONNECTION ERROR: ${message}`);
    }
  }
}

const ethPriceLoader = new EthPriceLoader();

export async function getEASFeeAmount(usdFeeAmount: number): Promise<bigint> {
  await ethPriceLoader.init();
  const ethPrice = await ethPriceLoader.getPrice();
  if (!Number.isFinite(ethPrice) || ethPrice <= 0) {
    logger.error("ETH PRICE ERROR: No ETH price available to compute the EAS fee");
    throw new ApiError("Unable to compute the attestation fee, please try again later", "500_SERVER_ERROR");
  }
  const ethFeeAmount = usdFeeAmount / ethPrice;
  return parseEther(ethFeeAmount.toFixed(18));
}
