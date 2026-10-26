import { useMemo, useState } from "react";

import { FileText } from "lucide-react";

import notices from "../third-party-notices.json" with { type: "json" };
import { SidePanel } from "./ui/side-panel.js";

interface ThirdPartyNoticesPanelProps {
  onClose: () => void;
  open: boolean;
}

/**
 * Loaded lazily: the notice data is ~59 kB and no operator needs it to join a
 * call, so it must stay out of the first bundle.
 */
export default function ThirdPartyNoticesPanel({ onClose, open }: ThirdPartyNoticesPanelProps) {
  const [query, setQuery] = useState("");

  const filteredNotices = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return notices;
    }
    return notices.filter((notice) => notice.name.toLowerCase().includes(normalized));
  }, [query]);

  return (
    <SidePanel
      icon={<FileText className="h-4 w-4 text-muted-foreground" />}
      onClose={onClose}
      open={open}
      title="Third-party notices"
      zIndexClassName="z-[60]"
    >
      <div className="sticky top-0 z-10 border-b border-border bg-background px-4 py-3">
        <label className="sr-only" htmlFor="notices-search">
          Search third-party notices
        </label>
        <input
          autoFocus
          className="w-full rounded-md border border-input bg-muted/30 px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          id="notices-search"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search packages…"
          type="search"
          value={query}
        />
      </div>
      {filteredNotices.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">
          No packages match “{query.trim()}”.
        </p>
      ) : (
        <div className="divide-y divide-border/40">
          {filteredNotices.map((notice) => (
            <div className="flex items-start justify-between gap-3 px-4 py-2.5" key={notice.name}>
              <div className="min-w-0">
                {notice.url ? (
                  <a
                    className="truncate text-sm font-medium text-foreground underline decoration-border underline-offset-4 hover:text-primary hover:decoration-primary"
                    href={notice.url}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {notice.name}
                  </a>
                ) : (
                  <span className="truncate text-sm font-medium text-foreground">{notice.name}</span>
                )}
              </div>
              <span className="flex-shrink-0 rounded border border-border/60 bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                {notice.license}
              </span>
            </div>
          ))}
        </div>
      )}
    </SidePanel>
  );
}
