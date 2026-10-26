import * as Progress from "@radix-ui/react-progress";

import { useChannelLevel } from "../../media/level-store.js";

export function ChannelLevelMeter({
  channelId,
  channelName,
}: {
  channelId: string;
  channelName: string;
}) {
  const level = useChannelLevel(channelId);

  return (
    <div className="mt-3 space-y-1">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{channelName} level</span>
        <span>{level}%</span>
      </div>
      <Progress.Root
        aria-label={`${channelName} channel level`}
        className="relative h-2 overflow-hidden rounded-full bg-secondary/70"
        max={100}
        value={level}
      >
        <Progress.Indicator
          className="h-full w-full rounded-full bg-primary transition-transform duration-150"
          style={{ transform: `translateX(-${100 - level}%)` }}
        />
      </Progress.Root>
    </div>
  );
}
