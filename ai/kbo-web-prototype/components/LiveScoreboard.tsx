"use client";

import { useEffect, useRef, useState } from "react";
import { filterResultHighlights } from "@/lib/kbo/highlights";
import { teamColor } from "@/lib/kbo/teamColors";
import type { NormalizedGame } from "@/lib/kbo/types";
import Boxscore from "./Boxscore";
import LineupTable from "./LineupTable";
import styles from "./LiveScoreboard.module.css";
import StrikeZoneChart from "./StrikeZoneChart";
import WinRateBar from "./WinRateBar";

const POLL_MS = 3000;
const FLASH_MS = 1400;

const STATUS_LABEL: Record<NormalizedGame["status"], string> = {
  STARTED: "LIVE",
  RESULT: "경기 종료",
  READY: "경기 전",
  BEFORE: "경기 전",
  CANCEL: "경기 취소",
  SUSPENDED: "경기 중단",
};

function Dots({ filled, total, color }: { filled: number; total: number; color: string }) {
  return (
    <span className={styles.dots}>
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={styles.dot}
          style={{ background: i < filled ? color : "var(--border)" }}
        />
      ))}
    </span>
  );
}

function Diamond({ bases }: { bases: NormalizedGame["bases"] }) {
  const base = (occupied: boolean) => (occupied ? "#facc15" : "#2a3040");
  return (
    <svg viewBox="0 0 100 100" className={styles.diamond} aria-label="주자 상황">
      <polygon points="50,20 80,50 50,80 20,50" fill="none" stroke="#3a4152" strokeWidth="2" />
      <rect x="44" y="72" width="12" height="12" fill="#4b5163" transform="rotate(45 50 78)" />
      <rect x="72" y="44" width="12" height="12" fill={base(bases.first)} transform="rotate(45 78 50)" />
      <rect x="44" y="16" width="12" height="12" fill={base(bases.second)} transform="rotate(45 50 22)" />
      <rect x="16" y="44" width="12" height="12" fill={base(bases.third)} transform="rotate(45 22 50)" />
    </svg>
  );
}

function timeOf(iso: string): string {
  return iso.slice(11, 16);
}

export default function LiveScoreboard({
  gameId,
  frameOverride,
}: {
  gameId: string;
  // 목업 재생 위치 수동 고정 (null/undefined = 자동 재생). 다른 실제 경기엔 영향 없음.
  frameOverride?: number | null;
}) {
  const [game, setGame] = useState<NormalizedGame | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flashSide, setFlashSide] = useState<"home" | "away" | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevScoreRef = useRef<{ home: number; away: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    prevScoreRef.current = null;
    const url =
      frameOverride != null ? `/api/relay/${gameId}?frame=${frameOverride}` : `/api/relay/${gameId}`;

    const poll = async () => {
      try {
        const res = await fetch(url, { cache: "no-store" });
        const data = await res.json();
        if (cancelled) return;
        if (data.error) throw new Error(data.error);
        const next = data as NormalizedGame;

        const prev = prevScoreRef.current;
        if (prev && next.status === "STARTED") {
          if (next.awayScore > prev.away) triggerFlash("away");
          else if (next.homeScore > prev.home) triggerFlash("home");
        }
        prevScoreRef.current = { home: next.homeScore, away: next.awayScore };

        setGame(next);
        setError(null);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) timerRef.current = setTimeout(poll, POLL_MS);
      }
    };

    const triggerFlash = (side: "home" | "away") => {
      setFlashSide(side);
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      flashTimerRef.current = setTimeout(() => setFlashSide(null), FLASH_MS);
    };

    void poll();
    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    };
  }, [gameId, frameOverride]);

  if (error && !game) return <p style={{ color: "#f87171" }}>불러오기 실패: {error}</p>;
  if (!game) return <p style={{ color: "var(--dim)" }}>로딩 중...</p>;

  const isLive = game.status === "STARTED";
  const isResult = game.status === "RESULT";
  const isPreGame = game.status === "BEFORE" || game.status === "READY";

  const awayTag =
    isResult && game.winner != null
      ? game.winner === "AWAY"
        ? "★ 승"
        : game.winner === "DRAW"
          ? "무"
          : "패"
      : null;
  const homeTag =
    isResult && game.winner != null
      ? game.winner === "HOME"
        ? "★ 승"
        : game.winner === "DRAW"
          ? "무"
          : "패"
      : null;

  const highlights = isResult ? filterResultHighlights(game.recentPlays) : game.recentPlays;
  const stale = Math.floor((Date.now() - game.fetchedAt) / 1000);

  return (
    <div className={styles.card}>
      <div className={styles.statusRow}>
        <span className={isLive ? styles.live : styles.statusDim}>
          {isLive && <span className={styles.pulse} />}
          {STATUS_LABEL[game.status]}
        </span>
        {game.stadium && <span className={styles.dim}>· {game.stadium}</span>}
        {isLive && stale > 15 && <span className={styles.stale}>⚠ {stale}s 전 갱신</span>}
      </div>

      <div className={styles.scoreRow}>
        <div className={styles.team}>
          <span className={styles.teamName} style={{ color: teamColor(game.awayTeamName) }}>
            {game.awayTeamName}
            {awayTag && <span className={styles.tag}> {awayTag}</span>}
          </span>
          <span className={`${styles.score} ${flashSide === "away" ? styles.flash : ""}`}>
            {game.awayScore}
          </span>
        </div>
        <div className={styles.center}>
          {isLive ? (
            <>
              <div className={styles.inning}>
                {game.inning}회{game.topBottom === "top" ? "초" : "말"}
              </div>
              <div className={styles.count}>
                <span>
                  B <Dots filled={game.ball} total={3} color="#4ade80" />
                </span>
                <span>
                  S <Dots filled={game.strike} total={2} color="#facc15" />
                </span>
                <span>
                  O <Dots filled={game.out} total={2} color="#f87171" />
                </span>
              </div>
            </>
          ) : isPreGame ? (
            <div className={styles.dim}>{timeOf(game.gameDateTime)} 시작</div>
          ) : (
            <div className={styles.dim}>vs</div>
          )}
        </div>
        <div className={styles.team}>
          <span className={styles.teamName} style={{ color: teamColor(game.homeTeamName) }}>
            {homeTag && <span className={styles.tag}>{homeTag} </span>}
            {game.homeTeamName}
          </span>
          <span className={`${styles.score} ${flashSide === "home" ? styles.flash : ""}`}>
            {game.homeScore}
          </span>
        </div>
      </div>

      {isLive && game.winRate && (
        <WinRateBar
          awayName={game.awayTeamName}
          homeName={game.homeTeamName}
          away={game.winRate.away}
          home={game.winRate.home}
        />
      )}

      {isLive && (
        <div className={styles.liveBlock}>
          <Diamond bases={game.bases} />
          <div className={styles.players}>
            {game.batterStats && (
              <div>
                <span className={styles.dim}>타자</span> {game.batterStats.name}
                {game.batterStats.seasonAvg && (
                  <span className={styles.dim}> AVG {game.batterStats.seasonAvg}</span>
                )}
              </div>
            )}
            {game.pitcherStats && (
              <div>
                <span className={styles.dim}>투수</span> {game.pitcherStats.name}
                {game.pitcherStats.seasonEra && (
                  <span className={styles.dim}> ERA {game.pitcherStats.seasonEra}</span>
                )}
              </div>
            )}
          </div>
          <StrikeZoneChart pitches={game.currentAtBatPitches} />
        </div>
      )}

      {isLive && game.lineups && (
        <div className={styles.lineupBlock}>
          <LineupTable
            teamName={game.topBottom === "top" ? game.awayTeamName : game.homeTeamName}
            slots={game.topBottom === "top" ? game.lineups.away : game.lineups.home}
            currentBatterPcode={game.currentBatterPcode}
          />
        </div>
      )}

      {isResult && game.homeRheb && game.awayRheb && (
        <Boxscore
          awayName={game.awayTeamName}
          homeName={game.homeTeamName}
          away={game.awayRheb}
          home={game.homeRheb}
        />
      )}

      {isResult && (game.winPitcher || game.losePitcher) && (
        <div className={styles.metaBlock}>
          {game.winPitcher && (
            <div>
              <span className={styles.dim}>승리투수</span> {game.winPitcher}
            </div>
          )}
          {game.losePitcher && (
            <div>
              <span className={styles.dim}>패전투수</span> {game.losePitcher}
            </div>
          )}
        </div>
      )}

      {isPreGame && (
        <div className={styles.metaBlock}>
          {(game.awayStarter || game.homeStarter) && (
            <div>
              <span className={styles.dim}>선발</span> {game.awayStarter ?? "미정"} vs{" "}
              {game.homeStarter ?? "미정"}
            </div>
          )}
          {game.weather && (
            <div>
              <span className={styles.dim}>날씨</span> {game.weather}
            </div>
          )}
          {game.broadChannel && (
            <div>
              <span className={styles.dim}>중계</span> {game.broadChannel}
            </div>
          )}
        </div>
      )}

      {game.inningLine.away.length > 0 && (
        <table className={styles.inningTable}>
          <thead>
            <tr>
              <th />
              {game.inningLine.away.map((_, i) => (
                <th key={i}>{i + 1}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className={styles.dim}>{game.awayTeamName}</td>
              {game.inningLine.away.map((v, i) => (
                <td key={i}>{v}</td>
              ))}
            </tr>
            <tr>
              <td className={styles.dim}>{game.homeTeamName}</td>
              {game.inningLine.home.map((v, i) => (
                <td key={i}>{v}</td>
              ))}
            </tr>
          </tbody>
        </table>
      )}

      {highlights.length > 0 && (
        <div className={styles.recent}>
          <div className={styles.dim}>{isResult ? "하이라이트" : "최근 플레이"}</div>
          <ul>
            {highlights.slice(0, 8).map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </div>
      )}

      {error && <p className={styles.dim}>새로고침 실패 (마지막 데이터 유지): {error}</p>}
    </div>
  );
}
