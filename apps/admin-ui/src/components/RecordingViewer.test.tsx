import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RecordingViewer } from "./RecordingViewer.js";

const lines = [
  { timestamp: 1_000, event: "recording:start", detail: "Production" },
  { timestamp: 2_000, event: "talk:start", userId: "usr-1", username: "Camera 1" },
  { timestamp: 7_000, event: "talk:stop", userId: "usr-1", username: "Camera 1" },
  { timestamp: 8_000, event: "recording:stop" },
];

describe("RecordingViewer", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders the talk log and participant summary from the event file", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        statusText: "OK",
        text: async () => lines.map((line) => JSON.stringify(line)).join("\n"),
      })),
    );

    render(
      <RecordingViewer
        filename="Production_2026-10-26.jsonl"
        onClose={() => undefined}
        sessionToken="token"
      />,
    );

    expect(await screen.findByText("Production")).toBeInTheDocument();
    expect(await screen.findByText("Talk log")).toBeInTheDocument();
    expect(screen.getAllByText("Camera 1").length).toBeGreaterThan(0);
    expect(screen.getByText("Duration")).toBeInTheDocument();
    expect(screen.getByText("0:07")).toBeInTheDocument();
    expect(screen.getByText("Total talk time")).toBeInTheDocument();
    expect(screen.getAllByText("0:05").length).toBeGreaterThan(0);
    expect(screen.getByText("Participants").parentElement).toHaveTextContent("1");
  });

  it("shows a recoverable error when the recording cannot be loaded", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 404,
        statusText: "Not Found",
        text: async () => "",
      })),
    );

    render(
      <RecordingViewer
        filename="missing.jsonl"
        onClose={() => undefined}
        sessionToken="token"
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("404 Not Found");
  });
});
