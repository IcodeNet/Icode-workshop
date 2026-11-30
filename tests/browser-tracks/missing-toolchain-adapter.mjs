// A runtime adapter whose toolchain is never installed, for the toolchain
// browser tests (playwright.toolchain.config.mjs): detect reports it missing
// the way a real adapter does when its executable is not on the PATH.
export default {
  id: "fixture-sdk",
  apiVersion: 1,
  detect: async () => [{ level: "error", message: "Fixture SDK unavailable. Install/configure its toolchain before running this lab." }],
  prepare: async () => {},
  run: async () => {
    throw new Error("The Fixture SDK is not installed");
  },
};
