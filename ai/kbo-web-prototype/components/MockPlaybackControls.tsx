"use client";

import { type CSSProperties, useEffect, useState } from "react";
import { FRAME_MS, MOCK_FRAME_COUNT } from "@/lib/kbo/mock";

function currentAutoIndex(): number {
  return Math.floor(Date.now() / FRAME_MS) % MOCK_FRAME_COUNT;
}

export default function MockPlaybackControls({
  frameOverride,
  onChange,
}: {
  frameOverride: number | null;
  onChange: (next: number | null) => void;
}) {
  const isAuto = frameOverride == null;
  const [, tick] = useState(0);

  // 자동 재생 중엔 슬라이더 위치가 서버와 계속 맞도록 1초마다 재계산.
  useEffect(() => {
    if (!isAuto) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [isAuto]);

  const displayIndex = frameOverride ?? currentAutoIndex();
  const goto = (i: number) => onChange(Math.max(0, Math.min(MOCK_FRAME_COUNT - 1, i)));

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        marginBottom: 16,
        fontSize: 13,
        color: "var(--dim)",
      }}
    >
      <button type="button" onClick={() => goto(displayIndex - 1)} style={btnStyle}>
        ◀
      </button>
      <input
        type="range"
        min={0}
        max={MOCK_FRAME_COUNT - 1}
        value={displayIndex}
        onChange={(e) => goto(Number(e.target.value))}
        style={{ flex: 1 }}
      />
      <button type="button" onClick={() => goto(displayIndex + 1)} style={btnStyle}>
        ▶
      </button>
      <span style={{ minWidth: 48, textAlign: "center" }}>
        {displayIndex + 1} / {MOCK_FRAME_COUNT}
      </span>
      <button
        type="button"
        onClick={() => onChange(null)}
        disabled={isAuto}
        style={{
          ...btnStyle,
          color: isAuto ? "var(--accent)" : "var(--text)",
          minWidth: 110,
          textAlign: "center",
        }}
      >
        {isAuto ? "● 자동재생 중" : "자동재생"}
      </button>
    </div>
  );
}

const btnStyle: CSSProperties = {
  padding: "4px 10px",
  background: "var(--panel)",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  cursor: "pointer",
};
