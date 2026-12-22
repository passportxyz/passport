import { jest, it, describe, expect, beforeEach } from "@jest/globals";
import axios from "axios";
import { VerifiableCredential } from "@gitcoin/passport-types";
import { autoVerifyStamps } from "../src/utils/identityHelper.js";
import request from "supertest";
import { app } from "../src/server.js";

const mockedAutoVerifyStamps = autoVerifyStamps as jest.MockedFunction<typeof autoVerifyStamps>;

jest.mock("axios");

jest.mock("../src/utils/identityHelper", () => ({
  ...jest.requireActual<typeof import("../src/utils/identityHelper")>("../src/utils/identityHelper"),
  autoVerifyStamps: jest.fn(),
}));

const apiKey = process.env.SCORER_API_KEY;

const actualAxios = jest.requireActual<typeof axios>("axios");
(axios.isAxiosError as unknown as jest.Mock).mockImplementation(actualAxios.isAxiosError as any);

// Build the error axios rejects with when the scorer answers with a non-2xx status
const scorerError = (status: number, data?: object) =>
  new actualAxios.AxiosError(
    `Request failed with status code ${status}`,
    "ERR_BAD_REQUEST",
    undefined,
    {},
    {
      status,
      statusText: "",
      data,
      headers: {},
      config: {} as any,
    }
  );

const address = "0x0000000000000000000000000000000000000000";

const mockScore = { score: 0.5 };

describe("autoVerificationHandler", function () {
  beforeEach(() => {
    // Clear the spy stats
    jest.clearAllMocks();

    (axios.get as jest.Mock<() => Promise<{ data: { embed_rate_limit: string } }>>).mockResolvedValueOnce({
      data: {
        embed_rate_limit: "125/15m",
      },
    });

    jest.spyOn(axios, "post").mockImplementation((autoVerificationFields: any): Promise<any> => {
      return new Promise((resolve, reject) => {
        resolve({
          data: { score: mockScore },
        });
      });
    });

    mockedAutoVerifyStamps.mockImplementation(async (autoVerificationFields: any): Promise<any> => {
      return new Promise((resolve, reject) => {
        resolve({
          credentials: [] as VerifiableCredential[],
          credentialErrors: [],
        });
      });
    });
  });

  it("properly calls autoVerifyStamps and addStampsAndGetScore", async () => {
    // as each signature is unique, each request results in unique output
    const body = {
      address: "0x0000000000000000000000000000000000000000",
      scorerId: "123",
    };

    const response = await request(app)
      .post(`/embed/auto-verify`)
      .set("Accept", "application/json")
      .set("x-api-key", "test")
      .send(body)
      .expect(200)
      .expect("Content-Type", /json/);

    expect(response.body).toEqual({
      ...mockScore,
      credentialErrors: [],
    });

    expect(autoVerifyStamps).toHaveBeenCalledTimes(1);
    expect(autoVerifyStamps).toHaveBeenCalledWith(body);

    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(axios.post).toHaveBeenCalledWith(
      `${process.env.SCORER_ENDPOINT}/internal/embed/stamps/0x0000000000000000000000000000000000000000`,
      {
        stamps: expect.any(Array),
        scorer_id: "123",
      },
      {
        headers: {
          Authorization: apiKey,
        },
      }
    );
  });

  it("properly calls autoVerifyStamps and addStampsAndGetScore when credentialIds are provided", async () => {
    // as each signature is unique, each request results in unique output
    const body = {
      address: "0x0000000000000000000000000000000000000000",
      scorerId: "123",
      credentialIds: ["provider-1", "provider-2"],
    };

    const response = await request(app)
      .post(`/embed/auto-verify`)
      .set("Accept", "application/json")
      .set("x-api-key", "test")
      .send(body)
      .expect(200)
      .expect("Content-Type", /json/);

    expect(response.body).toEqual({
      ...mockScore,
      credentialErrors: [],
    });

    expect(autoVerifyStamps).toHaveBeenCalledTimes(1);
    expect(autoVerifyStamps).toHaveBeenCalledWith(body);

    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(axios.post).toHaveBeenCalledWith(
      `${process.env.SCORER_ENDPOINT}/internal/embed/stamps/0x0000000000000000000000000000000000000000`,
      {
        stamps: expect.any(Array),
        scorer_id: "123",
      },
      {
        headers: {
          Authorization: apiKey,
        },
      }
    );
  });

  it("should return credentialErrors when some verifications fail", async () => {
    const body = {
      address: "0x0000000000000000000000000000000000000000",
      scorerId: "123",
      credentialIds: ["provider-1", "provider-2", "provider-3"],
    };

    const mockCredentialErrors = [
      { provider: "provider-2", error: "Verification failed", code: 403 },
      { provider: "provider-3", error: "Provider error", code: 400 },
    ];

    mockedAutoVerifyStamps.mockImplementation(async () => ({
      credentials: [
        {
          "@context": ["https://www.w3.org/2018/credentials/v1"],
          type: ["VerifiableCredential"],
          credentialSubject: { id: "test", provider: "provider-1" },
          issuer: "test",
          issuanceDate: new Date().toISOString(),
          expirationDate: new Date().toISOString(),
          proof: {} as any,
        },
      ],
      credentialErrors: mockCredentialErrors,
    }));

    const response = await request(app)
      .post(`/embed/auto-verify`)
      .set("Accept", "application/json")
      .set("x-api-key", "test")
      .send(body)
      .expect(200)
      .expect("Content-Type", /json/);

    expect(response.body).toEqual({
      ...mockScore,
      credentialErrors: mockCredentialErrors,
    });

    expect(autoVerifyStamps).toHaveBeenCalledTimes(1);
    expect(autoVerifyStamps).toHaveBeenCalledWith(body);
  });

  it("should handle when all verifications fail", async () => {
    const body = {
      address: "0x0000000000000000000000000000000000000000",
      scorerId: "123",
      credentialIds: ["provider-1", "provider-2"],
    };

    const mockCredentialErrors = [
      { provider: "provider-1", error: "Verification failed", code: 403 },
      { provider: "provider-2", error: "Provider error", code: 400 },
    ];

    mockedAutoVerifyStamps.mockImplementation(async () => ({
      credentials: [],
      credentialErrors: mockCredentialErrors,
    }));

    const response = await request(app)
      .post(`/embed/auto-verify`)
      .set("Accept", "application/json")
      .set("x-api-key", "test")
      .send(body)
      .expect(200)
      .expect("Content-Type", /json/);

    expect(response.body).toEqual({
      ...mockScore,
      credentialErrors: mockCredentialErrors,
    });
  });
});

describe("scorer error handling", function () {
  beforeEach(() => {
    jest.clearAllMocks();

    mockedAutoVerifyStamps.mockImplementation(async () => ({
      credentials: [] as VerifiableCredential[],
      credentialErrors: [],
    }));
  });

  const mockRateLimitResponse = () =>
    (axios.get as jest.Mock<() => Promise<unknown>>).mockResolvedValueOnce({
      data: { embed_rate_limit: "125/15m" },
    });

  it("returns 401 instead of 500 when the partner API key is rejected by the scorer", async () => {
    (axios.get as jest.Mock<() => Promise<unknown>>).mockRejectedValueOnce(
      scorerError(401, { detail: "Unauthorized" })
    );

    const response = await request(app)
      .get(`/embed/score/123/${address}`)
      .set("x-api-key", "bad-key")
      .expect(401)
      .expect("Content-Type", /json/);

    expect(response.body).toEqual({ error: "Invalid API key", code: 401 });
    // The score is never requested for a request that failed authentication
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  it("returns 400 with the scorer's reason when auto-verify is called with an unknown scorerId", async () => {
    mockRateLimitResponse();
    (axios.post as jest.Mock<() => Promise<unknown>>).mockRejectedValueOnce(
      scorerError(400, { detail: "Invalid scorer_id" })
    );

    const response = await request(app)
      .post(`/embed/auto-verify`)
      .set("x-api-key", "test")
      .send({ address, scorerId: "999999" })
      .expect(400)
      .expect("Content-Type", /json/);

    expect(response.body).toEqual({ error: "Invalid scorer_id", code: 400 });
  });

  it("returns 400 with the scorer's reason when the score is requested for an unknown scorerId", async () => {
    mockRateLimitResponse();
    (axios.get as jest.Mock<() => Promise<unknown>>).mockRejectedValueOnce(
      scorerError(404, {
        error: "not_found",
        message: "Scorer configuration not found for community_id: 999999",
      })
    );

    const response = await request(app)
      .get(`/embed/score/999999/${address}`)
      .set("x-api-key", "test")
      .expect(400)
      .expect("Content-Type", /json/);

    expect(response.body).toEqual({
      error: "Scorer configuration not found for community_id: 999999",
      code: 400,
    });
  });

  it("falls back to a generic message when the scorer gives no reason", async () => {
    mockRateLimitResponse();
    (axios.get as jest.Mock<() => Promise<unknown>>).mockRejectedValueOnce(scorerError(404));

    const response = await request(app).get(`/embed/score/999999/${address}`).set("x-api-key", "test").expect(400);

    expect(response.body).toEqual({ error: "Invalid scorerId", code: 400 });
  });

  it.each([401, 500])("still returns 500 when the scorer responds with %i", async (status) => {
    mockRateLimitResponse();
    (axios.get as jest.Mock<() => Promise<unknown>>).mockRejectedValueOnce(
      scorerError(status, { detail: "something went wrong" })
    );

    const response = await request(app).get(`/embed/score/123/${address}`).set("x-api-key", "test").expect(500);

    expect(response.body.code).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain(apiKey);
  });

  it("still returns 500 when the scorer returns no score", async () => {
    mockRateLimitResponse();
    (axios.get as jest.Mock<() => Promise<unknown>>).mockResolvedValueOnce({ data: {} });

    const response = await request(app).get(`/embed/score/123/${address}`).set("x-api-key", "test").expect(500);

    expect(response.body).toEqual({ error: "No score returned from Scorer Embed API", code: 500 });
  });
});
