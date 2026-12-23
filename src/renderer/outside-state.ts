import { NOTHING_OUTSIDE, type OutsideState } from "@shared/outside";
import { create } from "zustand";

export const useOutside = create<OutsideState>()(() => NOTHING_OUTSIDE);

export async function followOutside() {
  window.chatApps.onState((state) => useOutside.setState(state));
  useOutside.setState(await window.chatApps.getState());
}
