import { JsonLd } from "@/components/json-ld";
import { NFTRoles } from "@/components/nft-roles";
import { sortedRolesNFT } from "@/data/nftRoleInfo";
import { buildPageJsonLd } from "@/lib/seo";

export default function PytheniansPage() {
  return (
    <>
      <JsonLd data={buildPageJsonLd("/pythenians")} />
      <NFTRoles nftRoles={sortedRolesNFT} />
    </>
  );
}
