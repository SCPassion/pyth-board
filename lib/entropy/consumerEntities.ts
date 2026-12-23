/**
 * Curated public attributions for Pyth Entropy consumer contracts.
 *
 * Guidelines for adding entries (mirroring `lib/growth/holderEntities.ts`):
 * - Verify every attribution against a primary source (block explorer label,
 *   official protocol docs, or verified GitHub deployment manifest).
 * - Include the full `source` URL so reviewers can audit each label.
 * - Never guess or fabricate attributions from heuristics alone.
 */

export type EntropyConsumerCategory =
  | "gaming"
  | "defi"
  | "prediction"
  | "nft / loot"
  | "protocol";

export type EntropyConsumerEntity = {
  chainId: number;
  address: string;
  label: string;
  category: EntropyConsumerCategory;
  source: string;
};

export const ENTROPY_CONSUMER_ENTITIES: EntropyConsumerEntity[] = [];

const ENTROPY_CONSUMER_BY_KEY = new Map<string, EntropyConsumerEntity>(
  ENTROPY_CONSUMER_ENTITIES.map((entity) => [
    `${entity.chainId}:${entity.address.toLowerCase()}`,
    entity,
  ]),
);

export function lookupConsumerEntity(
  chainId: number,
  address: string,
): EntropyConsumerEntity | undefined {
  if (!address) return undefined;
  return ENTROPY_CONSUMER_BY_KEY.get(`${chainId}:${address.toLowerCase()}`);
}
