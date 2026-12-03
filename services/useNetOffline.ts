import { useEffect, useState } from "react";
import NetInfo from "@react-native-community/netinfo";

/** Build 3 tap: one live connection state for the Offline pill on every tab (no pull needed). */
export function useNetOffline(): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(
    () =>
      NetInfo.addEventListener((state) => {
        setOffline(state?.isConnected === false || state?.isInternetReachable === false);
      }),
    [],
  );
  return offline;
}
