import { type FormEvent } from "react";

import { type RealtimeConnectionState } from "@cuecommx/core";
import { AlertTriangle, Megaphone, QrCode, RadioTower, Waypoints } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  type AdminDashboardUser,
  type AuthSuccessResponse,
  type ChannelInfo,
  type DiscoveryResponse,
  type StatusResponse,
} from "@cuecommx/protocol";

import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card.js";
import { inputClassName } from "../lib/form-styles.js";

interface DashboardPageProps {
  status?: StatusResponse;
  loading: boolean;
  error?: string;
  session?: AuthSuccessResponse;
  discovery?: DiscoveryResponse;
  adminRealtimeState: RealtimeConnectionState;
  users: AdminDashboardUser[];
  channels: ChannelInfo[];
  allPageActive?: { userId: string; username: string };
  unlatchPendingChannelId?: string;
  setupPending: boolean;
  setupError?: string;
  loginPending: boolean;
  loginError?: string;
  setupUsername: string;
  setupPin: string;
  loginUsername: string;
  loginPin: string;
  onSetupUsernameChange: (v: string) => void;
  onSetupPinChange: (v: string) => void;
  onLoginUsernameChange: (v: string) => void;
  onLoginPinChange: (v: string) => void;
  onSetupAdmin: (e: FormEvent<HTMLFormElement>) => void;
  onAdminLogin: (e: FormEvent<HTMLFormElement>) => void;
  onUnlatchChannel: (channelId: string) => void;
}

export function DashboardPage({
  status,
  loading,
  error,
  session,
  discovery,
  adminRealtimeState,
  users,
  channels,
  allPageActive,
  unlatchPendingChannelId,
  setupPending,
  setupError,
  loginPending,
  loginError,
  setupUsername,
  setupPin,
  loginUsername,
  loginPin,
  onSetupUsernameChange,
  onSetupPinChange,
  onLoginUsernameChange,
  onLoginPinChange,
  onSetupAdmin,
  onAdminLogin,
  onUnlatchChannel,
}: DashboardPageProps) {
  const multipleDetectedInterfaces = (discovery?.detectedInterfaces.length ?? 0) > 1;
  const suggestedAnnouncedHost =
    discovery?.announcedHost ?? discovery?.detectedInterfaces[0]?.address;
  const activeTalkerRows = channels
    .map((channel) => ({
      channel,
      talkers: users.filter((user) => user.activeTalkChannelIds.includes(channel.id)),
    }))
    .filter((row) => row.talkers.length > 0);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="space-y-6">
        <header className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">
              CueCommX Admin
            </h1>
            <div className="flex flex-wrap items-center gap-2">
              {status ? <Badge variant="accent">Protocol v{status.protocolVersion}</Badge> : null}
              {session ? (
                <Badge variant={adminRealtimeState === "connected" ? "success" : "warning"}>
                  {adminRealtimeState === "connected" ? "Live sync connected" : "Live sync reconnecting"}
                </Badge>
              ) : null}
            </div>
          </div>
          {status ? (
            <p className="text-sm leading-6 text-muted-foreground">
              <span className="font-medium text-foreground">{status.name}</span> ·{" "}
              {status.connectedUsers} of {status.maxUsers} connected · {status.channels} channel
              {status.channels === 1 ? "" : "s"} · {users.length} managed user
              {users.length === 1 ? "" : "s"} ·{" "}
              {status.needsAdminSetup ? "Create the first admin next." : "Admin setup complete."}
            </p>
          ) : null}
        </header>

        {loading ? (
          <Card>
            <CardContent className="flex items-center gap-3 text-sm text-muted-foreground">
              <RadioTower className="h-4 w-4 text-primary" />
              Loading server status...
            </CardContent>
          </Card>
        ) : null}

        {error ? (
          <Card className="border-danger/50">
            <CardContent className="flex items-center gap-3 text-sm text-danger" role="alert">
              <AlertTriangle aria-hidden="true" className="h-4 w-4" />
              {error}
            </CardContent>
          </Card>
        ) : null}

        {status ? (
          <>
            {!session ? (
              <Card>
                <CardHeader>
                  <CardTitle>
                    {status.needsAdminSetup ? "Create the first admin" : "Sign into admin"}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {status.needsAdminSetup ? (
                    <form className="space-y-4" onSubmit={onSetupAdmin}>
                      <p className="text-sm leading-6 text-muted-foreground">
                        The first admin gets access to every seeded channel so they can invite the
                        rest of the crew and start assigning permissions.
                      </p>
                      <div className="space-y-2">
                        <label className="text-sm font-medium text-foreground" htmlFor="setup-admin-name">
                          Admin name
                        </label>
                        <input
                          autoComplete="username"
                          className={inputClassName}
                          id="setup-admin-name"
                          onChange={(event) => onSetupUsernameChange(event.target.value)}
                          placeholder="Technical Director"
                          value={setupUsername}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-sm font-medium text-foreground" htmlFor="setup-admin-pin">
                          PIN
                        </label>
                        <input
                          autoComplete="new-password"
                          className={inputClassName}
                          id="setup-admin-pin"
                          onChange={(event) => onSetupPinChange(event.target.value)}
                          placeholder="Optional"
                          type="password"
                          value={setupPin}
                        />
                      </div>
                      <Button className="w-full justify-center" disabled={setupPending} size="lg" type="submit">
                        {setupPending ? "Creating admin..." : "Create first admin"}
                      </Button>
                    </form>
                  ) : (
                    <form className="space-y-4" onSubmit={onAdminLogin}>
                      <p className="text-sm leading-6 text-muted-foreground">
                        Sign in with an admin account to manage operators and assign channel access.
                      </p>
                      <div className="space-y-2">
                        <label className="text-sm font-medium text-foreground" htmlFor="admin-login-name">
                          Admin name
                        </label>
                        <input
                          autoComplete="username"
                          className={inputClassName}
                          id="admin-login-name"
                          onChange={(event) => onLoginUsernameChange(event.target.value)}
                          placeholder="Technical Director"
                          value={loginUsername}
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-sm font-medium text-foreground" htmlFor="admin-login-pin">
                          PIN
                        </label>
                        <input
                          autoComplete="current-password"
                          className={inputClassName}
                          id="admin-login-pin"
                          onChange={(event) => onLoginPinChange(event.target.value)}
                          placeholder="Optional"
                          type="password"
                          value={loginPin}
                        />
                      </div>
                      <Button className="w-full justify-center" disabled={loginPending} size="lg" type="submit">
                        {loginPending ? "Signing in..." : "Sign into admin"}
                      </Button>
                    </form>
                  )}

                  {setupError ? (
                    <div
                      className="rounded-xl border border-danger/50 bg-danger/10 px-4 py-3 text-sm text-danger"
                      role="alert"
                    >
                      {setupError}
                    </div>
                  ) : null}

                  {loginError ? (
                    <div
                      className="rounded-xl border border-danger/50 bg-danger/10 px-4 py-3 text-sm text-danger"
                      role="alert"
                    >
                      {loginError}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <CardTitle>Server identity</CardTitle>
                    <CardDescription>
                      Scan the QR or share the URL. All addresses stay on the local network.
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="grid gap-6 md:grid-cols-[auto_minmax(0,1fr)]">
                {discovery ? (
                  <>
                    <div className="mx-auto flex flex-col items-center gap-3">
                      <div className="rounded-2xl bg-white p-3">
                        <QRCodeSVG
                          aria-label="CueCommX connect QR"
                          includeMargin
                          size={132}
                          title="CueCommX connect QR"
                          value={discovery.primaryUrl}
                        />
                      </div>
                      <Badge variant="success">Scan to open server</Badge>
                    </div>

                    <div className="min-w-0 space-y-4">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-2 text-sm font-medium text-foreground">
                            <QrCode aria-hidden="true" className="h-4 w-4 text-primary" />
                            Primary connect URL
                          </span>
                          <Badge variant="accent">Primary discovery</Badge>
                        </div>
                        <a
                          className="block break-all text-sm text-primary underline decoration-border underline-offset-4 hover:decoration-primary"
                          href={discovery.primaryUrl}
                        >
                          {discovery.primaryUrl}
                        </a>
                      </div>

                      <div className="space-y-2 border-t border-border/60 pt-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-sm font-medium text-foreground">
                            <Waypoints aria-hidden="true" className="h-4 w-4 text-primary" />
                            Network confirmation
                          </span>
                          <Badge
                            variant={
                              discovery.announcedHost
                                ? "success"
                                : multipleDetectedInterfaces
                                  ? "warning"
                                  : "accent"
                            }
                          >
                            {discovery.announcedHost
                              ? "Pinned by announced IP"
                              : multipleDetectedInterfaces
                                ? "Multiple LAN interfaces"
                                : "Auto-selected LAN target"}
                          </Badge>
                        </div>
                        <p className="text-sm leading-6 text-muted-foreground">
                          {discovery.primaryHost
                            ? `CueCommX is using ${discovery.primaryHost} as the primary web URL via CUECOMMX_PRIMARY_HOST.`
                            : discovery.announcedHost
                              ? `CueCommX is pinned to ${discovery.announcedHost} via CUECOMMX_ANNOUNCED_IP.`
                              : multipleDetectedInterfaces
                                ? "CueCommX detected more than one LAN interface. Confirm the primary URL and pin the correct address before service day."
                                : "CueCommX is auto-selecting the available LAN address for QR and manual connect handoff."}
                        </p>

                        {discovery.detectedInterfaces.length ? (
                          <dl className="divide-y divide-border/60">
                            {discovery.detectedInterfaces.map((entry) => (
                              <div
                                className="flex flex-wrap items-baseline justify-between gap-2 py-2"
                                key={`${entry.name}-${entry.address}`}
                              >
                                <dt className="flex min-w-0 items-center gap-2 text-sm">
                                  <Badge
                                    variant={entry.url === discovery.primaryUrl ? "success" : "neutral"}
                                  >
                                    {entry.name}
                                  </Badge>
                                  <span className="truncate text-xs text-muted-foreground">
                                    {entry.address}
                                  </span>
                                </dt>
                                <dd className="min-w-0">
                                  <a
                                    className="break-all text-sm text-foreground underline decoration-border underline-offset-4 hover:decoration-primary"
                                    href={entry.url}
                                  >
                                    {entry.url}
                                  </a>
                                </dd>
                              </div>
                            ))}
                          </dl>
                        ) : null}

                        {suggestedAnnouncedHost ? (
                          <p className="text-xs leading-5 text-muted-foreground">
                            To pin the web URL to a host, set{" "}
                            <code>CUECOMMX_PRIMARY_HOST=comms.example.local</code>. To pin WebRTC
                            media routing, set{" "}
                            <code>CUECOMMX_ANNOUNCED_IP={suggestedAnnouncedHost}</code>. Restart
                            the server after changes.
                          </p>
                        ) : null}

                        {discovery.mdns ? (
                          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3 text-sm text-muted-foreground">
                            <Badge variant={discovery.mdns.enabled ? "success" : "warning"}>
                              {discovery.mdns.enabled
                                ? "mDNS broadcast active"
                                : "mDNS broadcast unavailable"}
                            </Badge>
                            <span className="font-mono text-xs">{discovery.mdns.serviceType}</span>
                            <span className="basis-full text-sm leading-6">
                              LAN clients can browse for this service automatically; QR and manual
                              URLs remain the fallback.
                            </span>
                            {discovery.mdns.error ? (
                              <span className="basis-full text-sm text-warning" role="alert">
                                {discovery.mdns.error}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>

                      {discovery.connectTargets.length > 0 ? (
                        <details className="border-t border-border/60 pt-4">
                          <summary className="cursor-pointer text-sm font-medium text-foreground">
                            Other LAN addresses ({discovery.connectTargets.length})
                          </summary>
                          <ul className="mt-2 divide-y divide-border/60">
                            {discovery.connectTargets.map((target) => (
                              <li
                                className="flex flex-wrap items-baseline justify-between gap-2 py-2"
                                key={target.id}
                              >
                                <span className="text-sm text-foreground">
                                  {target.label}
                                  <span className="ml-2 text-xs uppercase tracking-[0.16em] text-muted-foreground">
                                    {target.kind}
                                  </span>
                                </span>
                                <a
                                  className="break-all text-sm underline decoration-border underline-offset-4 hover:decoration-primary"
                                  href={target.url}
                                >
                                  {target.url}
                                </a>
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <div className="text-sm text-muted-foreground">
                    Loading QR and manual connect targets...
                  </div>
                )}
              </CardContent>
            </Card>

            {session ? (
              <Card>
                <CardHeader>
                  <CardTitle>Active talkers</CardTitle>
                  <CardDescription>
                    Channels with a live talker appear here; unlatch stops the channel for everyone.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {allPageActive ? (
                    <div className="flex items-center gap-3 rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm font-medium text-warning">
                      <Megaphone aria-hidden="true" className="h-4 w-4 shrink-0" /> All-Page active by{" "}
                      {allPageActive.username}
                    </div>
                  ) : null}
                  {activeTalkerRows.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No one is talking on any channel right now.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border/60">
                      {activeTalkerRows.map(({ channel, talkers }) => (
                        <li
                          className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                          key={channel.id}
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2">
                              <span
                                aria-hidden="true"
                                className="h-3 w-3 rounded-full"
                                style={{ backgroundColor: channel.color }}
                              />
                              <span className="font-medium text-foreground">{channel.name}</span>
                              <Badge variant="warning">
                                {talkers.length} live
                              </Badge>
                            </div>
                            <p className="text-sm text-muted-foreground">
                              {talkers.map((user) => user.username).join(", ")}
                            </p>
                          </div>
                          <Button
                            disabled={unlatchPendingChannelId === channel.id}
                            onClick={() => onUnlatchChannel(channel.id)}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            {unlatchPendingChannelId === channel.id ? "Unlatching…" : "Unlatch all"}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
