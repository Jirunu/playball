// kbo-cli(src/widgets.ts strikeZoneChart) 를 문자 그리드 대신 SVG 로 이식.
// 틀(존 박스)은 투구 유무와 무관하게 항상 표시하고, 투구 데이터가 있을 때만
// 점을 얹는다 — 타자가 바뀌어 currentAtBatPitches 가 비면 틀만 남는다.
import type { PitchMark } from "@/lib/kbo/types";
import styles from "./StrikeZoneChart.module.css";

const X_MIN = -1.7;
const X_MAX = 1.7;
const ZONE_HALF_X = 0.83; // 존 좌우 경계: 플레이트 반폭 0.708 + 공 반경
const Z_PAD = 0.7; // 존 상하 바깥 여유 (ft)
const DEFAULT_TOP_SZ = 3.4;
const DEFAULT_BOTTOM_SZ = 1.6;

const RESULT_COLOR: Record<string, string> = {
  B: "#4ade80", // 볼
  S: "#facc15", // 헛스윙
  T: "#facc15", // 루킹
  F: "#a3a37a", // 파울
  H: "#22d3ee", // 타격
};

const RESULT_LABEL: Record<string, string> = {
  B: "볼",
  S: "헛스윙",
  T: "루킹",
  F: "파울",
  H: "타격",
};

export default function StrikeZoneChart({ pitches }: { pitches: PitchMark[] }) {
  const last = pitches.length > 0 ? pitches[pitches.length - 1]! : null;
  const topSz = last?.topSz ?? DEFAULT_TOP_SZ;
  const bottomSz = last?.bottomSz ?? DEFAULT_BOTTOM_SZ;
  const plottable = pitches.filter((p) => p.x != null && p.z != null);

  const zMax = topSz + Z_PAD;
  const zMin = bottomSz - Z_PAD;

  const W = 200;
  const H = 200;
  const toX = (x: number) => ((x - X_MIN) / (X_MAX - X_MIN)) * W;
  const toY = (z: number) => H - ((z - zMin) / (zMax - zMin)) * H;

  const zoneX0 = toX(-ZONE_HALF_X);
  const zoneX1 = toX(ZONE_HALF_X);
  const zoneY0 = toY(topSz);
  const zoneY1 = toY(bottomSz);

  return (
    <div className={styles.wrap}>
      <div className={styles.dim}>
        투구 위치{last?.stance === "L" ? " · 좌타" : last?.stance === "R" ? " · 우타" : ""}
      </div>
      <div className={styles.row}>
        <svg viewBox={`0 0 ${W} ${H}`} className={styles.svg} role="img" aria-label="스트라이크존">
          <rect x={0} y={0} width={W} height={H} className={styles.bg} />
          <rect
            x={zoneX0}
            y={zoneY0}
            width={zoneX1 - zoneX0}
            height={zoneY1 - zoneY0}
            className={styles.zone}
          />
          {plottable.map((p) => (
            <g key={p.num} transform={`translate(${toX(p.x!)}, ${toY(p.z!)})`}>
              <circle r={11} fill={RESULT_COLOR[p.result] ?? "#6b7280"} opacity={0.9} />
              <text textAnchor="middle" dominantBaseline="central" className={styles.num}>
                {p.num}
              </text>
            </g>
          ))}
        </svg>
        <ul className={styles.list}>
          {pitches.length > 0 ? (
            pitches.map((p) => (
              <li key={p.num}>
                <span
                  className={styles.pitchNum}
                  style={{ color: RESULT_COLOR[p.result] ?? "#6b7280" }}
                >
                  {p.num}
                </span>
                {p.stuff ?? "?"}
                {p.speedKmh != null ? ` ${p.speedKmh}km/h` : ""} ·{" "}
                {RESULT_LABEL[p.result] ?? p.resultText}
              </li>
            ))
          ) : (
            <li className={styles.empty}>투구 대기 중</li>
          )}
        </ul>
      </div>
    </div>
  );
}
