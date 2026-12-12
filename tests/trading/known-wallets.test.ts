import { describe, expect, it } from "vitest";
import {
  DAO_TREASURY_ADDRESS,
  PYTHIAN_COUNCIL_OPS_MULTISIG_ADDRESS,
} from "@/data/pythReserveAddresses";
import { HOLDER_ENTITIES } from "@/lib/growth/holderEntities";
import { getKnownWallet, KNOWN_WALLETS } from "@/lib/trading/known-wallets";

describe("known-wallets", () => {
  it("tags Pyth DAO Reserve and Pythian Council Ops from repo constants", () => {
    const reserve = getKnownWallet(DAO_TREASURY_ADDRESS);
    expect(reserve).toMatchObject({
      address: DAO_TREASURY_ADDRESS,
      label: "Pyth DAO Reserve",
      category: "pyth",
    });

    const council = getKnownWallet(PYTHIAN_COUNCIL_OPS_MULTISIG_ADDRESS);
    expect(council).toMatchObject({
      address: PYTHIAN_COUNCIL_OPS_MULTISIG_ADDRESS,
      label: "Pythian Council Ops",
      category: "pyth",
    });
  });

  it("includes curated holder entities with normalized categories and labels", () => {
    const stakeCustody = getKnownWallet(
      "5WumPYv4jDPRqWjWr3EeybLczpcohHrMPShK9WQ85qfY",
    );
    expect(stakeCustody).toMatchObject({
      label: "Pyth Stake Custody",
      category: "pyth",
    });

    const wintermute = getKnownWallet(
      "44P5Ct5JkPz76Rs2K6juC65zXMpFRDrHatxcASJ4Dyra",
    );
    expect(wintermute).toMatchObject({
      label: "Wintermute",
      category: "market-maker",
    });

    const upbit = getKnownWallet("8m5Aj17QvyLXuS747LEWMhoQ7gWrSNXia2ZfpBK4C5za");
    expect(upbit).toMatchObject({
      label: "Upbit Hot Wallet",
      category: "exchange",
    });

    for (const entity of HOLDER_ENTITIES) {
      expect(KNOWN_WALLETS.has(entity.owner)).toBe(true);
    }
  });

  it("returns null for unknown or empty addresses", () => {
    expect(getKnownWallet("")).toBeNull();
    expect(
      getKnownWallet("11111111111111111111111111111111"),
    ).toBeNull();
  });
});
