import axios from "axios";
import { parseEther } from "ethers";
import { getEASFeeAmount } from "../src/utils/easFees.js";
import { PassportCache } from "@gitcoin/passport-platforms";
import { logger } from "../src/utils/logger.js";
import { serverUtils } from "../src/utils/identityHelper.js";

jest.mock("axios", () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    isAxiosError: (e: any) => Boolean(e?.isAxiosError),
  },
}));

const mockedGet = axios.get as jest.Mock;
const ALCHEMY_KEY = "test-alchemy-key";
const SIX_MINUTES = 1000 * 60 * 6;

const alchemyResponse = (value: string) => ({
  data: {
    data: [
      {
        symbol: "ETH",
        prices: [{ currency: "usd", value, lastUpdatedAt: "2026-12-10T00:00:00Z" }],
        error: null,
      },
    ],
  },
});

// In-memory stand-in for Redis, keyed like the real cache
let store: Record<string, string>;

const mockCache = () => {
  jest.spyOn(PassportCache.prototype, "get").mockImplementation((key: string) => Promise.resolve(store[key] ?? null));
  jest.spyOn(PassportCache.prototype, "set").mockImplementation((key: string, value: string) => {
    store[key] = value;
    return Promise.resolve();
  });
};

jest.spyOn(PassportCache.prototype, "init").mockImplementation(() => Promise.resolve());

describe("getEASFeeAmount", () => {
  let loggerSpy: jest.SpyInstance;

  beforeEach(() => {
    process.env.ALCHEMY_API_KEY = ALCHEMY_KEY;
    store = {};
    mockCache();
    mockedGet.mockReset();
    loggerSpy = jest.spyOn(logger, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(PassportCache.prototype, "init").mockImplementation(() => Promise.resolve());
  });

  it("fetches the ETH/USD price from Alchemy and computes the fee", async () => {
    mockedGet.mockResolvedValueOnce(alchemyResponse("3000.00"));

    const result = await getEASFeeAmount(2);

    expect(result).toEqual(parseEther((2 / 3000).toFixed(18)));
    expect(mockedGet).toHaveBeenCalledTimes(1);
    const [url, config] = mockedGet.mock.calls[0];
    expect(url).toBe("https://api.g.alchemy.com/prices/v1/tokens/by-symbol");
    expect(config.params).toEqual({ symbols: "ETH" });
    expect(config.headers.Authorization).toBe(`Bearer ${ALCHEMY_KEY}`);
    expect(config.timeout).toBeGreaterThan(0);
    expect(store.ethPrice).toBe("3000");
    expect(store.ethPriceLastUpdate).toBeDefined();
  });

  it("uses the cached price without calling Alchemy while the cache is fresh", async () => {
    store = { ethPrice: "2500", ethPriceLastUpdate: (Date.now() - 1000).toString() };

    const result = await getEASFeeAmount(2);

    expect(result).toEqual(parseEther((2 / 2500).toFixed(18)));
    expect(mockedGet).not.toHaveBeenCalled();
  });

  it("calls Alchemy only once across calls within the cache period", async () => {
    mockedGet.mockResolvedValue(alchemyResponse("3000"));

    await getEASFeeAmount(2);
    await getEASFeeAmount(3);
    await getEASFeeAmount(4);

    expect(mockedGet).toHaveBeenCalledTimes(1);
  });

  it("calls Alchemy again once the cache period is exceeded", async () => {
    mockedGet.mockResolvedValue(alchemyResponse("3000"));

    await getEASFeeAmount(2);
    store.ethPriceLastUpdate = (Date.now() - SIX_MINUTES).toString();
    await getEASFeeAmount(2);

    expect(mockedGet).toHaveBeenCalledTimes(2);
  });

  it("falls back to the stale cached price when Alchemy returns an HTTP error, without logging the key", async () => {
    store = { ethPrice: "2000", ethPriceLastUpdate: (Date.now() - SIX_MINUTES).toString() };
    mockedGet.mockRejectedValueOnce({
      isAxiosError: true,
      message: "Request failed with status code 401",
      response: { status: 401, data: "Must be authenticated!" },
      config: { headers: { Authorization: `Bearer ${ALCHEMY_KEY}` } },
    });

    const result = await getEASFeeAmount(2);

    expect(result).toEqual(parseEther((2 / 2000).toFixed(18)));
    expect(loggerSpy).toHaveBeenCalledWith("ETH PRICE ERROR: Failed to get ETH price, HTTP 401");
    for (const call of loggerSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain(ALCHEMY_KEY);
    }
  });

  it("falls back to the stale cached price when the request times out", async () => {
    store = { ethPrice: "2000", ethPriceLastUpdate: (Date.now() - SIX_MINUTES).toString() };
    mockedGet.mockRejectedValueOnce({
      isAxiosError: true,
      code: "ECONNABORTED",
      message: "timeout of 5000ms exceeded",
    });

    const result = await getEASFeeAmount(2);

    expect(result).toEqual(parseEther((2 / 2000).toFixed(18)));
    expect(loggerSpy).toHaveBeenCalledWith(
      "ETH PRICE ERROR: Failed to get ETH price, ECONNABORTED: timeout of 5000ms exceeded"
    );
  });

  it.each([
    ["an empty body", {}],
    ["no ETH entry", { data: [] }],
    ["a per-symbol error", { data: [{ symbol: "ETH", prices: [], error: "Token not found" }] }],
    ["no USD price", { data: [{ symbol: "ETH", prices: [{ currency: "eur", value: "2800" }], error: null }] }],
    ["a non-numeric value", { data: [{ symbol: "ETH", prices: [{ currency: "usd", value: "abc" }], error: null }] }],
    ["a zero value", { data: [{ symbol: "ETH", prices: [{ currency: "usd", value: "0" }], error: null }] }],
  ])("ignores a malformed response with %s and keeps the cached price", async (_label, body) => {
    store = { ethPrice: "2000", ethPriceLastUpdate: (Date.now() - SIX_MINUTES).toString() };
    mockedGet.mockResolvedValueOnce({ data: body });

    const result = await getEASFeeAmount(2);

    expect(result).toEqual(parseEther((2 / 2000).toFixed(18)));
    expect(store.ethPrice).toBe("2000");
    expect(loggerSpy).toHaveBeenCalledWith(expect.stringMatching(/^ETH PRICE ERROR: Failed to get ETH price, Error: /));
  });

  it("throws a 500 ApiError, not a TypeError, when the fetch fails and nothing is cached", async () => {
    mockedGet.mockRejectedValueOnce({ isAxiosError: true, message: "fail", response: { status: 401 } });

    const error = await getEASFeeAmount(2).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(serverUtils.ApiError);
    expect((error as InstanceType<typeof serverUtils.ApiError>).statusCode).toBe(500);
    expect(loggerSpy).toHaveBeenCalledWith("ETH PRICE ERROR: No ETH price available to compute the EAS fee");
  });

  it("throws a 500 ApiError when ALCHEMY_API_KEY is missing and nothing is cached", async () => {
    delete process.env.ALCHEMY_API_KEY;

    await expect(getEASFeeAmount(2)).rejects.toBeInstanceOf(serverUtils.ApiError);
    expect(mockedGet).not.toHaveBeenCalled();
    expect(loggerSpy).toHaveBeenCalledWith(
      "ETH PRICE ERROR: Failed to get ETH price, Error: ALCHEMY_API_KEY is not configured"
    );
  });

  it("logs Redis errors when caching the price fails, and still uses the previously cached price", async () => {
    store = { ethPrice: "2000", ethPriceLastUpdate: (Date.now() - SIX_MINUTES).toString() };
    mockedGet.mockResolvedValueOnce(alchemyResponse("3000"));
    jest.spyOn(PassportCache.prototype, "set").mockRejectedValueOnce(new Error("Failed to store in cache"));

    const result = await getEASFeeAmount(2);

    expect(result).toEqual(parseEther((2 / 2000).toFixed(18)));
    expect(loggerSpy).toHaveBeenCalledWith(
      "REDIS CONNECTION ERROR: Failed to cache ETH price, Error: Failed to store in cache"
    );
  });
});
