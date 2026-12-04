// A facilitator in this process, for the offline demo and tests: it checks an x402 `exact` EIP-3009 payment the way a
// facilitator's verify does (the signature recovers to the payer, and it pays the route's payee the route's price in
// the route's asset), and settles nothing. With it, the whole x402 exchange runs with no network and no funds.
import { verifyTypedData } from "viem";

const AUTH = [
  { name: "from", type: "address" },
  { name: "to", type: "address" },
  { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" },
  { name: "validBefore", type: "uint256" },
  { name: "nonce", type: "bytes32" },
];

export function localFacilitator({ network = "eip155:84532", chainId = 84532 } = {}) {
  const seen = [];
  const check = async (payload, req) => {
    const auth = payload?.payload?.authorization;
    const signature = payload?.payload?.signature;
    if (!auth || !signature) return { isValid: false, invalidReason: "not_eip3009" };
    const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
    if (!same(auth.to, req.payTo) || String(auth.value) !== String(req.amount)) return { isValid: false, invalidReason: "wrong_terms", payer: auth.from };
    const ok = await verifyTypedData({
      address: auth.from,
      domain: { name: req.extra?.name, version: req.extra?.version, chainId, verifyingContract: req.asset },
      types: { TransferWithAuthorization: AUTH },
      primaryType: "TransferWithAuthorization",
      message: { ...auth, value: BigInt(auth.value), validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore) },
      signature,
    });
    return ok ? { isValid: true, payer: auth.from } : { isValid: false, invalidReason: "invalid_signature", payer: auth.from };
  };
  return {
    seen,
    getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: "exact", network }], extensions: [], signers: {} }),
    verify: async (payload, req) => (seen.push({ step: "verify", payload, req }), check(payload, req)),
    settle: async (payload, req) => {
      seen.push({ step: "settle", payload, req });
      const v = await check(payload, req);
      return v.isValid ? { success: true, transaction: "", network, payer: v.payer } : { success: false, errorReason: v.invalidReason, transaction: "", network };
    },
  };
}
