/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as buybackMetrics from "../buybackMetrics.js";
import type * as crons from "../crons.js";
import type * as holderRankingModel from "../holderRankingModel.js";
import type * as http from "../http.js";
import type * as news from "../news.js";
import type * as pythBuybackSnapshots from "../pythBuybackSnapshots.js";
import type * as pythEntropy from "../pythEntropy.js";
import type * as pythEntropyAdmin from "../pythEntropyAdmin.js";
import type * as pythEntropyPrune from "../pythEntropyPrune.js";
import type * as pythEntropySync from "../pythEntropySync.js";
import type * as pythGovernanceStakerCollection from "../pythGovernanceStakerCollection.js";
import type * as pythGovernanceStakers from "../pythGovernanceStakers.js";
import type * as pythHolderCollection from "../pythHolderCollection.js";
import type * as pythHolderRankings from "../pythHolderRankings.js";
import type * as pythHolders from "../pythHolders.js";
import type * as pythPriceFeedCollection from "../pythPriceFeedCollection.js";
import type * as pythPriceFeeds from "../pythPriceFeeds.js";
import type * as pythPro from "../pythPro.js";
import type * as pythTrading from "../pythTrading.js";
import type * as pythTradingSync from "../pythTradingSync.js";
import type * as reserveSnapshots from "../reserveSnapshots.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  buybackMetrics: typeof buybackMetrics;
  crons: typeof crons;
  holderRankingModel: typeof holderRankingModel;
  http: typeof http;
  news: typeof news;
  pythBuybackSnapshots: typeof pythBuybackSnapshots;
  pythEntropy: typeof pythEntropy;
  pythEntropyAdmin: typeof pythEntropyAdmin;
  pythEntropyPrune: typeof pythEntropyPrune;
  pythEntropySync: typeof pythEntropySync;
  pythGovernanceStakerCollection: typeof pythGovernanceStakerCollection;
  pythGovernanceStakers: typeof pythGovernanceStakers;
  pythHolderCollection: typeof pythHolderCollection;
  pythHolderRankings: typeof pythHolderRankings;
  pythHolders: typeof pythHolders;
  pythPriceFeedCollection: typeof pythPriceFeedCollection;
  pythPriceFeeds: typeof pythPriceFeeds;
  pythPro: typeof pythPro;
  pythTrading: typeof pythTrading;
  pythTradingSync: typeof pythTradingSync;
  reserveSnapshots: typeof reserveSnapshots;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
