/** @type {import('ts-jest').JestConfigWithTsJest} **/
module.exports = {
  testEnvironment: "node",
  // tsc also emits the tests into dist/, where jest.mock is not hoisted
  testPathIgnorePatterns: ["/node_modules/", "/dist/"],
  transform: {
    "^.+\.tsx?$": ["ts-jest", {}],
  },
};
