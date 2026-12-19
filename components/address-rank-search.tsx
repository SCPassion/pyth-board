"use client";

import { useId, useState } from "react";

export type AddressRankResult = { message: string; tone: "found" | "info" };

const solanaAddress = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function AddressRankSearch({ onLookup }: { onLookup: (address: string) => AddressRankResult }) {
  const inputId = useId();
  const [input, setInput] = useState("");
  const [checkedAddress, setCheckedAddress] = useState("");
  const result = checkedAddress
    ? solanaAddress.test(checkedAddress)
      ? onLookup(checkedAddress)
      : { message: "Enter a valid Solana wallet address.", tone: "info" as const }
    : null;

  return <div className="mt-4">
    <form className="relative" onSubmit={event => { event.preventDefault(); setCheckedAddress(input.trim()); }}>
      <label htmlFor={inputId} className="sr-only">Check a wallet address</label>
      <div className="flex gap-2">
        <input id={inputId} type="search" value={input} onChange={event => { setInput(event.target.value); setCheckedAddress(""); }} autoComplete="off" autoCapitalize="none" spellCheck={false}
          placeholder="Paste a Solana address" className="font-data min-w-0 flex-1 rounded-lg border border-[rgba(232,236,244,0.16)] bg-[#232936] px-3 py-2 text-sm text-[#F3F1EC] placeholder:text-[#6E7687] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]" />
        <button type="submit" className="rounded-lg border border-[#E6B85C]/40 bg-[#E6B85C]/10 px-3 py-2 text-xs font-medium text-[#F5D58E] transition-colors hover:bg-[#E6B85C]/18 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]">Check</button>
      </div>
    </form>
    {result && <p role="status" className={`mt-2 text-xs leading-relaxed ${result.tone === "found" ? "text-[#8CE6DD]" : "text-[#A6ADBC]"}`}>{result.message}</p>}
  </div>;
}
