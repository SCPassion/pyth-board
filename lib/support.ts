export const SUPPORT_SOLANA_ADDRESS =
  "3YTuW6tC1fWKVVxtubQjC2DZVv8GGNLni4Ko8UdiQiEo";

export const SUPPORT_SOLSCAN_URL = `https://solscan.io/account/${SUPPORT_SOLANA_ADDRESS}`;

export const SUPPORT_CREATOR_NAME = "SCPTech";
export const SUPPORT_CREATOR_HANDLE = "@scp_web3";
export const SUPPORT_CREATOR_X_URL = "https://x.com/scp_web3";
export const SUPPORT_CREATOR_AVATAR = "/SCP1.jpg";
export const SUPPORT_QR_SRC = "/support-qr.svg";

export const SUPPORT_COPY = {
  eyebrow: "Community Support",
  heading: "Support Sightline",
  body: "Sightline (sightline.scptech.xyz, formerly pyth.scptech.xyz) is free, open-source, and independently maintained by SCPTech (@scp_web3). If it helps you track PYTH staking or follow the network, voluntary tips help cover hosting, RPC, and ongoing development.",
  networkBadge: "Solana network only",
  networkWarning:
    "Send only on the Solana network. Assets sent on other networks (e.g., Ethereum/EVM) cannot be recovered.",
  disclosure:
    "Recipient: SCPTech (@scp_web3) — personal maintainer wallet. Voluntary tips go solely to the independent creator of Sightline and are NOT affiliated with the Pyth DAO, Pyth Strategic Reserve, Pyth Data Association, Douro Labs, or the Pythian Council. Tips are non-refundable and grant no governance rights, tokens, or special access.",
} as const;

export const SUPPORT_ACCEPTED_TOKENS = [
  { symbol: "SOL", icon: "/sol.webp", alt: "SOL icon" },
  { symbol: "PYTH", icon: "/pyth.svg", alt: "PYTH icon" },
  { symbol: "USDC", icon: "/usdc.webp", alt: "USDC icon" },
] as const;
