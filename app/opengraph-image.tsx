import { ImageResponse } from "next/og";

export const alt = "WorkPulse — a private workspace for performance reviews and growth";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: 80,
          background: "#102a43",
          color: "#ffffff",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 24, marginBottom: 48 }}>
          <div
            style={{
              display: "flex",
              width: 88,
              height: 88,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 24,
              background: "#168c83",
              fontSize: 52,
              fontWeight: 800,
            }}
          >
            W
          </div>
          <div style={{ fontSize: 44, fontWeight: 800, letterSpacing: -2 }}>WorkPulse</div>
        </div>
        <div style={{ display: "flex", fontSize: 68, fontWeight: 800, letterSpacing: -3, lineHeight: 1.1 }}>
          Performance is a conversation,
        </div>
        <div style={{ display: "flex", fontSize: 68, fontWeight: 800, color: "#7bd8ca", letterSpacing: -3, lineHeight: 1.1 }}>
          not a score.
        </div>
        <div style={{ display: "flex", marginTop: 40, fontSize: 28, color: "#b8c9d4" }}>
          Reviews, progress, and people in one thoughtful workspace.
        </div>
      </div>
    ),
    size,
  );
}
