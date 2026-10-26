import { type RealtimeConnectionState } from "@cuecommx/core";
import { LayoutDashboard, Layers, Lock, Radio, Settings2, Users } from "lucide-react";
import { type AuthSuccessResponse } from "@cuecommx/protocol";

import { Badge } from "./ui/badge.js";
import { Button } from "./ui/button.js";
import { type AdminPage } from "../App.js";

interface AdminNavProps {
  currentPage: AdminPage;
  onNavigate: (page: AdminPage) => void;
  session?: AuthSuccessResponse;
  onSignOut: () => void;
  adminRealtimeState: RealtimeConnectionState;
}

interface NavItem {
  page: AdminPage;
  label: string;
  icon: React.ReactNode;
  requiresSession: boolean;
}

const navItems: NavItem[] = [
  { page: "dashboard", label: "Dashboard", icon: <LayoutDashboard aria-hidden="true" className="h-4 w-4" />, requiresSession: false },
  { page: "users", label: "Users", icon: <Users aria-hidden="true" className="h-4 w-4" />, requiresSession: true },
  { page: "channels", label: "Channels", icon: <Radio aria-hidden="true" className="h-4 w-4" />, requiresSession: false },
  { page: "groups", label: "Groups", icon: <Layers aria-hidden="true" className="h-4 w-4" />, requiresSession: true },
  { page: "integrations", label: "Integrations", icon: <Settings2 aria-hidden="true" className="h-4 w-4" />, requiresSession: true },
];

export function AdminNav({
  currentPage,
  onNavigate,
  session,
  onSignOut,
  adminRealtimeState,
}: AdminNavProps) {
  return (
    <nav
      aria-label="Admin"
      className="flex w-full shrink-0 flex-col border-b border-border bg-card lg:min-h-screen lg:w-56 lg:border-b-0 lg:border-r"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border p-3 lg:block lg:p-4">
        <div>
          <p className="text-sm font-semibold text-foreground">CueCommX</p>
          <p className="text-xs text-muted-foreground">Admin</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1 px-2 py-2 lg:flex-1 lg:flex-col lg:gap-0 lg:px-0 lg:py-2">
        {navItems.map((item) => {
          const isActive = currentPage === item.page;
          const locked = item.requiresSession && !session;

          if (locked) {
            return (
              <button
                aria-label={`${item.label} — sign in as admin to access`}
                className="flex shrink-0 cursor-not-allowed items-center gap-2 rounded-lg px-3 py-3 text-sm text-muted-foreground/50 lg:w-full lg:rounded-none lg:px-4"
                disabled
                key={item.page}
                title="Sign in as admin to access this page"
                type="button"
              >
                {item.icon}
                <span>{item.label}</span>
                <Lock aria-hidden="true" className="ml-auto h-3 w-3" />
              </button>
            );
          }

          return (
            <button
              aria-current={isActive ? "page" : undefined}
              className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-3 text-sm transition-colors lg:w-full lg:rounded-none lg:px-4 ${
                isActive
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
              }`}
              key={item.page}
              onClick={() => onNavigate(item.page)}
              type="button"
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {!session ? (
        <p className="border-t border-border px-4 py-3 text-xs leading-5 text-muted-foreground">
          Sign in as admin to manage users, groups, and integrations.
        </p>
      ) : null}

      {session ? (
        <div className="mt-auto flex items-center justify-between gap-3 border-t border-border p-3 lg:block lg:space-y-3 lg:p-4">
          <div className="min-w-0 space-y-1">
            <p className="truncate text-sm font-medium text-foreground">{session.user.username}</p>
            <div className="flex items-center gap-2">
              <Badge variant="accent">{session.user.role}</Badge>
              <Badge variant={adminRealtimeState === "connected" ? "success" : "warning"}>
                {adminRealtimeState === "connected" ? "Live" : "Reconnecting"}
              </Badge>
            </div>
          </div>
          <Button
            className="shrink-0 justify-center lg:w-full"
            onClick={onSignOut}
            size="sm"
            type="button"
            variant="outline"
          >
            Sign Out
          </Button>
        </div>
      ) : null}
    </nav>
  );
}
