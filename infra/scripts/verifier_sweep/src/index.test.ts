import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { runSweeper } from "./index";
import { createChainSweeper, processChainSweeper, ChainSweeper } from "./ChainSweeper";

jest.mock("@aws-sdk/client-secrets-manager", () => ({
  SecretsManagerClient: jest.fn(),
  GetSecretValueCommand: jest.fn(),
}));

jest.mock("./ChainSweeper", () => ({
  ...jest.requireActual("./ChainSweeper"),
  createChainSweeper: jest.fn(),
  processChainSweeper: jest.fn(),
}));

const mockedCreateChainSweeper = createChainSweeper as jest.MockedFunction<typeof createChainSweeper>;
const mockedProcessChainSweeper = processChainSweeper as jest.MockedFunction<typeof processChainSweeper>;

const mockSend = jest.fn();
const destination = "0x2222222222222222222222222222222222222222";

describe("runSweeper config source", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, CHAIN_DEPOSIT_ADDRESSES: JSON.stringify({ "eth-sepolia": destination }) };
    delete process.env.SECRETS_ARN;
    delete process.env.CONFIG_SOURCE;
    delete process.env.ALCHEMY_API_KEY;
    delete process.env.PRIVATE_KEY;
    mockSend.mockReset();
    (SecretsManagerClient as jest.Mock).mockImplementation(() => ({ send: mockSend }));
    mockedCreateChainSweeper.mockReset().mockResolvedValue({} as ChainSweeper);
    mockedProcessChainSweeper.mockReset().mockResolvedValue();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("reads secrets from the environment when CONFIG_SOURCE is env, even with SECRETS_ARN set", async () => {
    process.env.CONFIG_SOURCE = "env";
    process.env.SECRETS_ARN = "arn:aws:secretsmanager:us-west-2:000000000000:secret:sweeper";
    process.env.ALCHEMY_API_KEY = "env-alchemy";
    process.env.PRIVATE_KEY = "env-key";

    const result = await runSweeper();

    expect(result.statusCode).toBe(200);
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockedCreateChainSweeper).toHaveBeenCalledWith(
      expect.objectContaining({ alchemyApiKey: "env-alchemy", privateKey: "env-key", feeDestination: destination })
    );
  });

  it("reads secrets from Secrets Manager by default, as the Lambda does", async () => {
    process.env.SECRETS_ARN = "arn:aws:secretsmanager:us-west-2:000000000000:secret:sweeper";
    process.env.ALCHEMY_API_KEY = "env-alchemy";
    process.env.PRIVATE_KEY = "env-key";
    mockSend.mockResolvedValue({
      SecretString: JSON.stringify({ ALCHEMY_API_KEY: "sm-alchemy", PRIVATE_KEY: "sm-key" }),
    });

    const result = await runSweeper();

    expect(result.statusCode).toBe(200);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockedCreateChainSweeper).toHaveBeenCalledWith(
      expect.objectContaining({ alchemyApiKey: "sm-alchemy", privateKey: "sm-key" })
    );
  });

  it("does not fall back to the environment when SECRETS_ARN is unset", async () => {
    process.env.ALCHEMY_API_KEY = "env-alchemy";
    process.env.PRIVATE_KEY = "env-key";

    const result = await runSweeper();

    expect(result.statusCode).toBe(500);
    expect(mockedCreateChainSweeper).not.toHaveBeenCalled();
  });

  it("rejects an unknown CONFIG_SOURCE", async () => {
    process.env.CONFIG_SOURCE = "aws";
    process.env.ALCHEMY_API_KEY = "env-alchemy";
    process.env.PRIVATE_KEY = "env-key";

    const result = await runSweeper();

    expect(result.statusCode).toBe(500);
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockedCreateChainSweeper).not.toHaveBeenCalled();
  });

  it("fails without touching any chain when env secrets are missing", async () => {
    process.env.CONFIG_SOURCE = "env";
    const result = await runSweeper();

    expect(result.statusCode).toBe(500);
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockedCreateChainSweeper).not.toHaveBeenCalled();
  });
});
