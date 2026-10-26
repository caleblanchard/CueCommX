import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";

import type { ChannelInfo } from "@cuecommx/protocol";

import { Button } from "./ui/button.js";

function SortableChannelItem({ channel }: { channel: ChannelInfo }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: channel.id,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div className="flex items-center gap-3 py-2" ref={setNodeRef} style={style}>
      <button
        {...attributes}
        {...listeners}
        aria-label={`Drag ${channel.name} to reorder`}
        className="flex h-9 w-9 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:cursor-grabbing [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
        type="button"
      >
        <GripVertical aria-hidden="true" className="h-4 w-4" />
      </button>
      <span
        aria-hidden="true"
        className="h-2.5 w-2.5 flex-shrink-0 rounded-full"
        style={{ backgroundColor: channel.color }}
      />
      <span className="text-sm text-foreground">{channel.name}</span>
    </div>
  );
}

interface ArrangeChannelsProps {
  channelOrder: string[];
  channels: ChannelInfo[];
  onOrderChange: (order: string[]) => void;
}

/**
 * Loaded lazily with @dnd-kit: ordering is a settings-only task and its drag
 * machinery should not ship in the first bundle.
 */
export default function ArrangeChannels({
  channelOrder,
  channels,
  onOrderChange,
}: ArrangeChannelsProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function handleDragEnd(event: DragEndEvent): void {
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    const base = channelOrder.length ? channelOrder : channels.map((channel) => channel.id);
    const oldIndex = base.indexOf(active.id as string);
    const newIndex = base.indexOf(over.id as string);
    if (oldIndex !== -1 && newIndex !== -1) {
      onOrderChange(arrayMove(base, oldIndex, newIndex));
    }
  }

  if (channels.length === 0) {
    return <p className="text-sm text-muted-foreground">No channels assigned.</p>;
  }

  return (
    <>
      <DndContext
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        sensors={sensors}
      >
        <SortableContext
          items={channels.map((channel) => channel.id)}
          strategy={verticalListSortingStrategy}
        >
          <div className="divide-y divide-border/60">
            {channels.map((channel) => (
              <SortableChannelItem channel={channel} key={channel.id} />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      {channelOrder.length > 0 ? (
        <Button
          className="mt-3 w-full justify-center"
          onClick={() => onOrderChange([])}
          size="sm"
          type="button"
          variant="ghost"
        >
          Reset to default order
        </Button>
      ) : null}
    </>
  );
}
