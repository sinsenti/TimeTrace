import { useSyncExternalStore } from "react";

const query = "(max-width: 600px)";
const subscribe = (notify: () => void) => {
  const media = window.matchMedia(query);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
};

export function useCompactRoster() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
