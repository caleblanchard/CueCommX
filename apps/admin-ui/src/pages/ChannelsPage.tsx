import { Headphones, Radio } from "lucide-react";
import { type FormEvent } from "react";

import { type AdminDashboardUser, type AuthSuccessResponse, type ChannelInfo } from "@cuecommx/protocol";

import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card.js";
import { inputClassName } from "../lib/form-styles.js";

interface ChannelsPageProps {
  session?: AuthSuccessResponse;
  channels: ChannelInfo[];
  users: AdminDashboardUser[];
  channelActionError?: string;
  channelDeletePendingId?: string;
  channelFormPending: boolean;
  editingChannelId?: string;
  channelName: string;
  channelColor: string;
  channelIsGlobal: boolean;
  channelType: "intercom" | "program" | "confidence";
  channelSourceUserId: string;
  channelPriority: number;
  onChannelNameChange: (v: string) => void;
  onChannelColorChange: (v: string) => void;
  onChannelIsGlobalChange: (v: boolean) => void;
  onChannelTypeChange: (v: "intercom" | "program" | "confidence") => void;
  onChannelSourceUserIdChange: (v: string) => void;
  onChannelPriorityChange: (v: number) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onCancelEdit: () => void;
  onEditChannel: (channel: ChannelInfo) => void;
  onDeleteChannel: (channel: ChannelInfo) => void;
}

const CHANNEL_TYPE_LABEL: Record<ChannelInfo["channelType"], string> = {
  intercom: "Intercom",
  program: "Program",
  confidence: "Confidence",
};

export function ChannelsPage({
  session,
  channels,
  users,
  channelActionError,
  channelDeletePendingId,
  channelFormPending,
  editingChannelId,
  channelName,
  channelColor,
  channelIsGlobal,
  channelType,
  channelSourceUserId,
  channelPriority,
  onChannelNameChange,
  onChannelColorChange,
  onChannelIsGlobalChange,
  onChannelTypeChange,
  onChannelSourceUserIdChange,
  onChannelPriorityChange,
  onSubmit,
  onCancelEdit,
  onEditChannel,
  onDeleteChannel,
}: ChannelsPageProps) {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="space-y-6">
        <header className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">Channels</h1>
          <p className="text-sm leading-6 text-muted-foreground">
            Configure intercom channels, program feeds, and confidence monitors.
          </p>
        </header>

        <Card>
          <CardHeader>
            <CardTitle>
              {editingChannelId
                ? "Edit channel"
                : session
                  ? "Create a channel"
                  : "Control-room palette"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            {session ? (
              <form className="space-y-4" onSubmit={onSubmit}>
                <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-foreground" htmlFor="channel-name">
                      Channel name
                    </label>
                    <input
                      className={inputClassName}
                      id="channel-name"
                      onChange={(event) => onChannelNameChange(event.target.value)}
                      placeholder="Front of House"
                      value={channelName}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-foreground" htmlFor="channel-color">
                      Channel color
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        aria-label="Pick channel color"
                        className="h-12 w-14 shrink-0 cursor-pointer rounded-xl border border-input bg-background p-1"
                        id="channel-color"
                        onChange={(event) => onChannelColorChange(event.target.value)}
                        type="color"
                        value={channelColor}
                      />
                      <input
                        aria-label="Channel hex color"
                        className={inputClassName}
                        onChange={(event) => onChannelColorChange(event.target.value)}
                        placeholder="#22C55E"
                        value={channelColor}
                      />
                    </div>
                  </div>
                </div>

                <label className="inline-flex items-center gap-3 text-sm text-foreground">
                  <input
                    checked={channelIsGlobal}
                    className="h-4 w-4 accent-primary"
                    onChange={(event) => onChannelIsGlobalChange(event.target.checked)}
                    type="checkbox"
                  />
                  Global channel (always visible regardless of active group)
                </label>

                <div className="space-y-2">
                  <span className="text-sm font-medium text-foreground">Channel type</span>
                  <div className="grid gap-2 sm:flex sm:flex-wrap sm:gap-4">
                    <label className="inline-flex items-center gap-2 text-sm text-foreground">
                      <input
                        checked={channelType === "intercom"}
                        className="h-4 w-4 accent-primary"
                        name="channelType"
                        onChange={() => onChannelTypeChange("intercom")}
                        type="radio"
                      />
                      Intercom (two-way talk)
                    </label>
                    <label className="inline-flex items-center gap-2 text-sm text-foreground">
                      <input
                        checked={channelType === "program"}
                        className="h-4 w-4 accent-primary"
                        name="channelType"
                        onChange={() => onChannelTypeChange("program")}
                        type="radio"
                      />
                      <Radio aria-hidden="true" className="h-3.5 w-3.5" /> Program (one-way feed)
                    </label>
                    <label className="inline-flex items-center gap-2 text-sm text-foreground">
                      <input
                        checked={channelType === "confidence"}
                        className="h-4 w-4 accent-primary"
                        name="channelType"
                        onChange={() => onChannelTypeChange("confidence")}
                        type="radio"
                      />
                      <Headphones aria-hidden="true" className="h-3.5 w-3.5" /> Confidence
                      (always-on monitor)
                    </label>
                  </div>
                </div>

                {channelType === "confidence" ? (
                  <p className="text-xs leading-5 text-muted-foreground">
                    Confidence channels are listen-only, always-on, and exempt from ducking.
                  </p>
                ) : null}

                {channelType === "program" ? (
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-foreground" htmlFor="sourceUser">
                      Source user (who produces audio on this feed)
                    </label>
                    <select
                      className={inputClassName}
                      id="sourceUser"
                      onChange={(event) => onChannelSourceUserIdChange(event.target.value)}
                      value={channelSourceUserId}
                    >
                      <option value="">— Select a source user —</option>
                      {users.map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.username} ({user.role})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                <div className="space-y-2">
                  <label className="text-sm font-medium text-foreground" htmlFor="channelPriority">
                    Priority (1 = lowest, 10 = highest)
                  </label>
                  <select
                    className={inputClassName}
                    id="channelPriority"
                    onChange={(event) => onChannelPriorityChange(Number(event.target.value))}
                    value={channelPriority}
                  >
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((p) => (
                      <option key={p} value={p}>
                        {p}
                        {p === 5 ? " (default)" : p >= 8 ? " (high)" : p <= 2 ? " (low)" : ""}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs leading-5 text-muted-foreground">
                    Higher-priority channels duck lower-priority channels when active.
                  </p>
                </div>

                <div className="flex flex-wrap gap-3">
                  <Button disabled={channelFormPending} type="submit">
                    {channelFormPending
                      ? editingChannelId
                        ? "Saving..."
                        : "Creating..."
                      : editingChannelId
                        ? "Save channel"
                        : "Create channel"}
                  </Button>
                  {editingChannelId ? (
                    <Button onClick={onCancelEdit} type="button" variant="outline">
                      Cancel editing
                    </Button>
                  ) : null}
                </div>
              </form>
            ) : (
              <p className="text-sm leading-6 text-muted-foreground">
                Sign in as an admin to create, rename, or remove channels.
              </p>
            )}

            {channelActionError ? (
              <div
                className="rounded-xl border border-danger/50 bg-danger/10 px-4 py-3 text-sm text-danger"
                role="alert"
              >
                {channelActionError}
              </div>
            ) : null}

            <div className="border-t border-border/60 pt-4">
              <ul className="divide-y divide-border/60">
                {channels.map((channel) => (
                  <li
                    className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                    key={channel.id}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 rounded-full"
                        style={{ backgroundColor: channel.color }}
                      />
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{channel.name}</p>
                        <p className="text-sm text-muted-foreground">
                          {CHANNEL_TYPE_LABEL[channel.channelType]} · priority {channel.priority}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">{channel.color}</span>
                      {channel.isGlobal ? <Badge variant="accent">Global</Badge> : null}
                      {channel.channelType === "program" ? (
                        <Badge variant="accent">
                          <Radio aria-hidden="true" className="inline h-3 w-3" /> Program
                        </Badge>
                      ) : null}
                      {channel.channelType === "confidence" ? (
                        <Badge variant="accent">
                          <Headphones aria-hidden="true" className="inline h-3 w-3" /> Confidence
                        </Badge>
                      ) : null}
                      {session ? (
                        <>
                          <Button
                            aria-label={`Edit ${channel.name}`}
                            onClick={() => onEditChannel(channel)}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            Edit
                          </Button>
                          <Button
                            aria-label={`Delete ${channel.name}`}
                            disabled={channelDeletePendingId === channel.id}
                            onClick={() => onDeleteChannel(channel)}
                            size="sm"
                            type="button"
                            variant="danger"
                          >
                            {channelDeletePendingId === channel.id ? "Deleting..." : "Delete"}
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
