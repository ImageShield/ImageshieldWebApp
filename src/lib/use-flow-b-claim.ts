"use client";

import { useSyncExternalStore } from "react";
import { savedAnswersInPlay } from "./saved-answers";

const subscribe = () => () => {};
const claimingSnapshot = () => savedAnswersInPlay() !== null;
const notOnServer = () => false;

/**
 * Whether this screen is flow b's, on its way to claiming saved answers - for the
 * screens both flows share (`/otp`), whose words differ: flow b has already seen its
 * score, so it is told what the code adds rather than promised the score again.
 *
 * False on the server and in the first client render, so a shared screen renders as
 * flow a's until mounted - the same text either way at hydration, then flow b's.
 */
export function useFlowBClaim(): boolean {
  return useSyncExternalStore(subscribe, claimingSnapshot, notOnServer);
}
