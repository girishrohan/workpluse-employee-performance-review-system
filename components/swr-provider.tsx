"use client";

import { SWRConfig } from "swr";

/**
 * Global SWR defaults.
 * - dedupe repeated mounts/tab switches for a few seconds (fast back/forward)
 * - keepPreviousData for snappy filter changes
 * - revalidateOnFocus off by default (individual live views can opt in)
 * Cache is in-memory only and is explicitly cleared on sign-out.
 */
export function SwrProvider({ children }: { children: React.ReactNode }) {
  return (
    <SWRConfig
      value={{
        provider: () => new Map(),
        revalidateOnFocus: false,
        dedupingInterval: 5000,
        keepPreviousData: true,
        shouldRetryOnError: false,
      }}
    >
      {children}
    </SWRConfig>
  );
}
