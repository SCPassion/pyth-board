import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "fetch pyth reserve holdings daily",
  { hours: 24 },
  internal.reserveSnapshots.runPythHoldingSnapshotJob,
  {}
);

crons.interval(
  "fetch pyth buyback metrics hourly",
  { hours: 1 },
  internal.pythBuybackSnapshots.runPythBuybackSnapshotJob,
  {}
);

crons.daily(
  "sync pyth pro douro reports",
  { hourUTC: 2, minuteUTC: 15 },
  internal.pythPro.syncDouroReports,
  {}
);

crons.daily("collect native PYTH holders", { hourUTC: 3, minuteUTC: 0 }, internal.pythHolderCollection.collect, {});

crons.daily("collect PYTH governance stakers", { hourUTC: 15, minuteUTC: 0 }, internal.pythGovernanceStakerCollection.collect, {});

crons.daily("collect public Pyth price-feed counts", { hourUTC: 4, minuteUTC: 15 }, internal.pythPriceFeedCollection.collect, {});

crons.interval(
  "discover pyth dex pools",
  { hours: 6 },
  internal.pythTradingSync.discoverPools,
  {}
);

crons.interval(
  "rollup pyth dex summaries",
  { minutes: 30 },
  internal.pythTrading.runIncrementalRollups,
  {}
);

crons.interval(
  "reconcile pyth dex trades",
  { minutes: 60 },
  internal.pythTradingSync.syncTrades,
  {}
);

crons.daily(
  "prune old pyth dex trades",
  { hourUTC: 5, minuteUTC: 0 },
  internal.pythTrading.pruneOldTrades,
  {}
);

crons.interval(
  "sync pyth entropy chains",
  { minutes: 30 },
  internal.pythEntropySync.syncEntropyChains,
  {}
);

crons.daily(
  "prune old pyth entropy data",
  { hourUTC: 5, minuteUTC: 30 },
  internal.pythEntropyPrune.pruneEntropyData,
  {}
);

crons.daily(
  "check pyth entropy chain registry",
  { hourUTC: 6, minuteUTC: 0 },
  internal.pythEntropyPrune.checkEntropyChainRegistry,
  {}
);

export default crons;
