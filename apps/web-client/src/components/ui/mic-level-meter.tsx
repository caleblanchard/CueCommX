import { useLocalLevel } from "../../media/level-store.js";
import { SignalMeter } from "./signal-meter.js";

export function MicLevelMeter() {
  const level = useLocalLevel();

  return <SignalMeter label="Mic input level" value={level} />;
}
