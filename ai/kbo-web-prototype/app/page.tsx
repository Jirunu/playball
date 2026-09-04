"use client";

import { useEffect, useState } from "react";
import LiveScoreboard from "@/components/LiveScoreboard";
import MockPlaybackControls from "@/components/MockPlaybackControls";
import { MOCK_BEFORE_ID, MOCK_GAME_ID, MOCK_RESULT_ID } from "@/lib/kbo/mock";
import type { ScheduleGame } from "@/lib/kbo/types";

export default function Page() {
  const [games, setGames] = useState<ScheduleGame[]>([]);
  const [selected, setSelected] = useState<string | null>(MOCK_GAME_ID);
  const [error, setError] = useState<string | null>(null);
  const [frameOverride, setFrameOverride] = useState<number | null>(null);

  useEffect(() => {
    fetch("/api/schedule")
      .then((r) => r.json())
      .then((data) => {
        if (data.error) throw new Error(data.error);
        const list = data.games as ScheduleGame[];
        setGames(list);
        // 진행중 경기가 있으면 그걸 기본 선택, 없으면 목업 데모 유지.
        const live = list.find((g) => g.statusCode === "STARTED");
        if (live) setSelected(live.gameId);
      })
      .catch((e) => setError(e.message));
  }, []);

  return (
    <main>
      <h1 style={{ fontSize: 20, fontWeight: 700 }}>KBO Live — 웹 프로토타입</h1>
      <p style={{ color: "var(--dim)", fontSize: 14 }}>
        kbo-cli 의 데이터 계층(정규화 로직)을 재사용한 Next.js 데모입니다.
      </p>

      {error && <p style={{ color: "#f87171" }}>에러: {error}</p>}

      <select
        value={selected ?? ""}
        onChange={(e) => {
          setSelected(e.target.value);
          setFrameOverride(null);
        }}
        style={{
          marginBottom: 16,
          padding: "6px 10px",
          background: "var(--panel)",
          color: "var(--text)",
          border: "1px solid var(--border)",
          borderRadius: 6,
        }}
      >
        <option value={MOCK_GAME_ID}>🎭 데모: 목업 라이브 경기 (삼성 vs KIA)</option>
        <option value={MOCK_RESULT_ID}>🎭 데모: 목업 경기 종료</option>
        <option value={MOCK_BEFORE_ID}>🎭 데모: 목업 경기 전</option>
        {games.map((g) => (
          <option key={g.gameId} value={g.gameId}>
            {g.awayTeamName} @ {g.homeTeamName} · {g.statusCode}
          </option>
        ))}
      </select>

      {selected === MOCK_GAME_ID && (
        <MockPlaybackControls frameOverride={frameOverride} onChange={setFrameOverride} />
      )}

      {selected && (
        <LiveScoreboard
          gameId={selected}
          frameOverride={selected === MOCK_GAME_ID ? frameOverride : undefined}
        />
      )}
    </main>
  );
}
