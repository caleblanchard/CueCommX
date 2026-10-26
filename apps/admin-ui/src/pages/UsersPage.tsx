import { type FormEvent } from "react";

import { Check, Circle, X } from "lucide-react";

import {
  type AdminDashboardUser,
  type AuthSuccessResponse,
  type ChannelInfo,
  type ChannelPermission,
  type GroupInfo,
  type ManagedUser,
  type UserRole,
} from "@cuecommx/protocol";

import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card.js";
import { inputClassName, selectClassName } from "../lib/form-styles.js";

interface UsersPageProps {
  session?: AuthSuccessResponse;
  channels: ChannelInfo[];
  groups: GroupInfo[];
  users: AdminDashboardUser[];
  usersLoading: boolean;
  userActionError?: string;
  deletePendingId?: string;
  forceMutePendingId?: string;
  userFormPending: boolean;
  editingUserId?: string;
  userUsername: string;
  userPin: string;
  userRole: UserRole;
  clearUserPin: boolean;
  userPermissions: ChannelPermission[];
  userGroupIds: string[];
  onUsernameChange: (v: string) => void;
  onPinChange: (v: string) => void;
  onRoleChange: (v: UserRole) => void;
  onClearPinChange: (v: boolean) => void;
  onPermissionChange: (channelId: string, key: "canListen" | "canTalk", value: boolean) => void;
  onGroupIdsChange: (groupIds: string[]) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onCancelEdit: () => void;
  onEditUser: (user: ManagedUser) => void;
  onDeleteUser: (user: ManagedUser) => void;
  onForceMute: (user: AdminDashboardUser) => void;
  formatChannelSummary: (user: ManagedUser, channels: ChannelInfo[]) => string;
  formatLiveTalkSummary: (user: AdminDashboardUser, channels: ChannelInfo[]) => string;
}

export function UsersPage({
  session,
  channels,
  groups,
  users,
  usersLoading,
  userActionError,
  deletePendingId,
  forceMutePendingId,
  userFormPending,
  editingUserId,
  userUsername,
  userPin,
  userRole,
  clearUserPin,
  userPermissions,
  userGroupIds,
  onUsernameChange,
  onPinChange,
  onRoleChange,
  onClearPinChange,
  onPermissionChange,
  onGroupIdsChange,
  onSubmit,
  onCancelEdit,
  onEditUser,
  onDeleteUser,
  onForceMute,
  formatChannelSummary,
  formatLiveTalkSummary,
}: UsersPageProps) {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="space-y-6">
        <header className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">Users</h1>
          <p className="text-sm leading-6 text-muted-foreground">
            Manage operators and assign channel access.
          </p>
        </header>

        {session ? (
          <>
            <Card>
              <CardHeader>
                <CardTitle>
                  {editingUserId ? "Edit operator permissions" : "Create an operator"}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <form className="space-y-5" onSubmit={onSubmit}>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-foreground" htmlFor="user-name">
                        Display name
                      </label>
                      <input
                        className={inputClassName}
                        id="user-name"
                        onChange={(event) => onUsernameChange(event.target.value)}
                        placeholder="Front of House"
                        value={userUsername}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-foreground" htmlFor="user-role">
                        Role
                      </label>
                      <select
                        className={selectClassName}
                        id="user-role"
                        onChange={(event) => onRoleChange(event.target.value as UserRole)}
                        value={userRole}
                      >
                        <option value="admin">Admin</option>
                        <option value="operator">Operator</option>
                        <option value="user">User</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
                    <div className="space-y-2">
                      <label className="text-sm font-medium text-foreground" htmlFor="user-pin">
                        {editingUserId ? "New PIN" : "PIN"}
                      </label>
                      <input
                        className={inputClassName}
                        id="user-pin"
                        onChange={(event) => onPinChange(event.target.value)}
                        placeholder={editingUserId ? "Leave blank to keep current PIN" : "Optional"}
                        type="password"
                        value={userPin}
                      />
                    </div>
                    {editingUserId ? (
                      <label className="inline-flex items-center gap-3 self-end pb-3 text-sm text-foreground">
                        <input
                          checked={clearUserPin}
                          className="h-4 w-4 accent-primary"
                          onChange={(event) => onClearPinChange(event.target.checked)}
                          type="checkbox"
                        />
                        Clear existing PIN
                      </label>
                    ) : null}
                  </div>

                  <div className="space-y-2 border-t border-border/60 pt-4">
                    <h3 className="text-sm font-semibold text-foreground">Channel permissions</h3>
                    <p className="text-sm leading-6 text-muted-foreground">
                      Assign only the channels this user should hear or transmit on.
                    </p>
                    <ul className="divide-y divide-border/60">
                      {channels.map((channel) => {
                        const permission = userPermissions.find(
                          (entry) => entry.channelId === channel.id,
                        ) ?? {
                          channelId: channel.id,
                          canListen: false,
                          canTalk: false,
                        };

                        return (
                          <li
                            className="flex flex-wrap items-center justify-between gap-3 py-3"
                            key={channel.id}
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <span
                                aria-hidden="true"
                                className="h-3 w-3 rounded-full"
                                style={{ backgroundColor: channel.color }}
                              />
                              <span className="font-medium text-foreground">{channel.name}</span>
                            </div>
                            <div className="flex gap-4 text-sm text-foreground">
                              <label className="inline-flex items-center gap-2 py-1">
                                <input
                                  checked={permission.canListen}
                                  className="h-4 w-4 accent-primary"
                                  onChange={(event) =>
                                    onPermissionChange(
                                      channel.id,
                                      "canListen",
                                      event.target.checked,
                                    )
                                  }
                                  type="checkbox"
                                />
                                Listen
                              </label>
                              <label className="inline-flex items-center gap-2 py-1">
                                <input
                                  checked={permission.canTalk}
                                  className="h-4 w-4 accent-primary"
                                  onChange={(event) =>
                                    onPermissionChange(channel.id, "canTalk", event.target.checked)
                                  }
                                  type="checkbox"
                                />
                                Talk
                              </label>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  {groups.length > 0 ? (
                    <div className="space-y-2 border-t border-border/60 pt-4">
                      <h3 className="text-sm font-semibold text-foreground">Group assignments</h3>
                      <p className="text-sm leading-6 text-muted-foreground">
                        No groups means the user sees every permitted channel. Assigning groups
                        limits the view to the active group plus global channels.
                      </p>
                      <ul className="divide-y divide-border/60">
                        {groups.map((group) => (
                          <li key={group.id}>
                            <label className="flex items-center gap-3 py-2.5 text-sm text-foreground">
                              <input
                                checked={userGroupIds.includes(group.id)}
                                className="h-4 w-4 accent-primary"
                                onChange={(event) =>
                                  onGroupIdsChange(
                                    event.target.checked
                                      ? [...userGroupIds, group.id]
                                      : userGroupIds.filter((id) => id !== group.id),
                                  )
                                }
                                type="checkbox"
                              />
                              {group.name}
                              <span className="text-muted-foreground">
                                ({group.channelIds.length} channel
                                {group.channelIds.length !== 1 ? "s" : ""})
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap gap-3">
                    <Button disabled={userFormPending} type="submit">
                      {userFormPending
                        ? editingUserId
                          ? "Saving..."
                          : "Creating..."
                        : editingUserId
                          ? "Save changes"
                          : "Create user"}
                    </Button>
                    {editingUserId ? (
                      <Button onClick={onCancelEdit} type="button" variant="outline">
                        Cancel editing
                      </Button>
                    ) : null}
                  </div>
                </form>

                {userActionError ? (
                  <div
                    className="rounded-xl border border-danger/50 bg-danger/10 px-4 py-3 text-sm text-danger"
                    role="alert"
                  >
                    {userActionError}
                  </div>
                ) : null}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Operators and admins</CardTitle>
              </CardHeader>
              <CardContent>
                {usersLoading ? (
                  <p className="text-sm text-muted-foreground">Loading users...</p>
                ) : users.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No users have been created yet.</p>
                ) : (
                  <ul className="divide-y divide-border/60">
                    {users.map((user) => (
                      <li
                        className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 lg:flex-row lg:items-start lg:justify-between"
                        key={user.id}
                      >
                        <div className="min-w-0 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-lg font-semibold text-foreground">{user.username}</p>
                            <Badge variant={user.online ? "success" : "neutral"}>
                              {user.online ? "Online" : "Offline"}
                            </Badge>
                            {user.talking ? <Badge variant="warning">Talking</Badge> : null}
                            <Badge variant={user.role === "admin" ? "accent" : "neutral"}>
                              {user.role}
                            </Badge>
                            {user.online && user.connectionQuality ? (
                              <Badge
                                variant={
                                  user.connectionQuality.grade === "poor"
                                    ? "danger"
                                    : user.connectionQuality.grade === "fair"
                                      ? "warning"
                                      : "success"
                                }
                              >
                                <Circle aria-hidden="true" className="inline h-2.5 w-2.5 fill-current" />
                                {user.connectionQuality.roundTripTimeMs}ms
                              </Badge>
                            ) : null}
                            {user.preflightStatus === "passed" ? (
                              <Badge variant="success">
                                <Check aria-hidden="true" className="inline h-3 w-3" /> Audio OK
                              </Badge>
                            ) : user.preflightStatus === "failed" ? (
                              <Badge variant="danger">
                                <X aria-hidden="true" className="inline h-3 w-3" /> Audio fail
                              </Badge>
                            ) : null}
                          </div>
                          <p className="text-sm leading-6 text-muted-foreground">
                            {formatChannelSummary(user, channels)}
                          </p>
                          {user.talking ? (
                            <p className="text-sm leading-6 text-warning">
                              {formatLiveTalkSummary(user, channels)}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <Button
                            aria-label={`Force-mute ${user.username}`}
                            disabled={
                              forceMutePendingId === user.id || !user.online || !user.talking
                            }
                            onClick={() => onForceMute(user)}
                            size="sm"
                            type="button"
                            variant="secondary"
                          >
                            {forceMutePendingId === user.id ? "Muting..." : "Force-mute"}
                          </Button>
                          <Button
                            aria-label={`Edit ${user.username}`}
                            onClick={() => onEditUser(user)}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            Edit
                          </Button>
                          <Button
                            aria-label={`Delete ${user.username}`}
                            disabled={deletePendingId === user.id || session?.user.id === user.id}
                            onClick={() => onDeleteUser(user)}
                            size="sm"
                            type="button"
                            variant="danger"
                          >
                            {deletePendingId === user.id ? "Deleting..." : "Delete"}
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </>
        ) : (
          <Card>
            <CardContent className="text-sm leading-6 text-muted-foreground">
              Sign in as an admin to manage the local roster.
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
