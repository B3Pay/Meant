// A tiny x402-protected API on Base Sepolia (@x402/express 2.33.0, the seller quickstart's shape): three paid routes.
// /weather costs 0.01 USDC to PAY_TO; /report costs 0.10 USDC to PAY_TO (over the agent's 0.05 cap, but under x402's
// own $1 default); /partner costs 0.01 USDC to another address (a payee the owner never allowed).
import express from "express";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { fileURLToPath } from "node:url";

export const NETWORK = "eip155:84532";
/** A payee the owner never named: the API's "partner". */
export const PARTNER = "0x1111111111111111111111111111111111111111";

/**
 * @param {{ payTo: string, facilitator: import("@x402/core/server").FacilitatorClient | string }} options  the payee,
 *   and a facilitator: its URL (x402.org's for Base Sepolia), or a client object (the local one in the tests)
 */
export function createApp({ payTo, facilitator }) {
  const client = typeof facilitator === "string" ? new HTTPFacilitatorClient({ url: facilitator }) : facilitator;
  const server = new x402ResourceServer(client).register(NETWORK, new ExactEvmScheme());
  const route = (price, to, description) => ({ accepts: [{ scheme: "exact", price, network: NETWORK, payTo: to }], description, mimeType: "application/json" });
  const app = express();
  app.use(
    paymentMiddleware(
      {
        "GET /weather": route("$0.01", payTo, "Today's weather"),
        "GET /report": route("$0.10", payTo, "A long weather report"),
        "GET /partner": route("$0.01", PARTNER, "The partner's forecast"),
      },
      server,
    ),
  );
  app.get("/weather", (_req, res) => res.json({ city: "Istanbul", forecast: "sunny", celsius: 14 }));
  app.get("/report", (_req, res) => res.json({ report: "..." }));
  app.get("/partner", (_req, res) => res.json({ forecast: "cloudy" }));
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.loadEnvFile(".env");
  } catch {} // no .env: the environment alone
  const { PAY_TO, FACILITATOR_URL = "https://x402.org/facilitator", PORT = "4021" } = process.env;
  if (!PAY_TO) throw new Error("set PAY_TO in .env (see .env.example)");
  createApp({ payTo: PAY_TO, facilitator: FACILITATOR_URL }).listen(Number(PORT), () => console.log(`x402 API on http://localhost:${PORT} (${NETWORK}, paid to ${PAY_TO})`));
}
