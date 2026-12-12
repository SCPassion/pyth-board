import {
  DAO_TREASURY_ADDRESS,
  PYTHIAN_COUNCIL_OPS_MULTISIG_ADDRESS,
} from "@/data/pythReserveAddresses";
import {
  HOLDER_ENTITIES,
  type HolderEntity,
} from "@/lib/growth/holderEntities";

export type KnownWalletCategory =
  | "pyth"
  | "market-maker"
  | "exchange"
  | "custodian";

export interface KnownWalletTag {
  address: string;
  label: string;
  category: KnownWalletCategory;
  description: string;
  source?: string;
}

const SHORT_SUFFIX_RE = /\s+\([1-9A-HJ-NP-Za-km-z]{4,6}\)$/;

function formatHolderEntityTag(entity: HolderEntity): KnownWalletTag {
  const cleanLabel = entity.label.replace(SHORT_SUFFIX_RE, "").trim();

  if (entity.category === "staking custody") {
    return {
      address: entity.owner,
      label: "Pyth Stake Custody",
      category: "pyth",
      description: entity.label,
      source: entity.source,
    };
  }

  if (entity.category === "trading firm") {
    return {
      address: entity.owner,
      label: cleanLabel.replace(/:\s*Hot Wallet$/i, "").trim(),
      category: "market-maker",
      description: entity.label,
      source: entity.source,
    };
  }

  if (entity.category === "custodian") {
    return {
      address: entity.owner,
      label: cleanLabel,
      category: "custodian",
      description: entity.label,
      source: entity.source,
    };
  }

  return {
    address: entity.owner,
    label: cleanLabel,
    category: "exchange",
    description: entity.label,
    source: entity.source,
  };
}

const PYTH_PROTOCOL_WALLETS: KnownWalletTag[] = [
  {
    address: DAO_TREASURY_ADDRESS,
    label: "Pyth DAO Reserve",
    category: "pyth",
    description: "Pyth DAO Strategic Reserve Treasury (OP-PIP-87)",
  },
  {
    address: PYTHIAN_COUNCIL_OPS_MULTISIG_ADDRESS,
    label: "Pythian Council Ops",
    category: "pyth",
    description: "Pythian Council Operations Multisig (Reserve Buybacks)",
  },
];

const entries: Array<[string, KnownWalletTag]> = [
  ...HOLDER_ENTITIES.map(
    (entity): [string, KnownWalletTag] => [
      entity.owner,
      formatHolderEntityTag(entity),
    ],
  ),
  // Protocol-level Pyth tags take precedence over generic explorer labels.
  ...PYTH_PROTOCOL_WALLETS.map(
    (wallet): [string, KnownWalletTag] => [wallet.address, wallet],
  ),
];

export const KNOWN_WALLETS: ReadonlyMap<string, KnownWalletTag> = new Map(
  entries,
);

export function getKnownWallet(address: string): KnownWalletTag | null {
  if (!address) return null;
  return KNOWN_WALLETS.get(address) ?? null;
}
