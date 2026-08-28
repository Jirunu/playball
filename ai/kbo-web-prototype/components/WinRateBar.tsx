// kbo-cli(src/widgets.ts winRateBar) 를 div 분할 바로 이식.
import { teamColor } from "@/lib/kbo/teamColors";
import styles from "./WinRateBar.module.css";

export default function WinRateBar({
  awayName,
  homeName,
  away,
  home,
}: {
  awayName: string;
  homeName: string;
  away: number;
  home: number;
}) {
  const total = away + home;
  if (total <= 0) return null;
  const awayPct = Math.max(0, Math.min(100, (away / total) * 100));
  return (
    <div className={styles.wrap}>
      <span className={styles.label} style={{ color: teamColor(awayName) }}>
        {awayName} {Math.round(away)}%
      </span>
      <div className={styles.bar}>
        <div
          className={styles.fill}
          style={{ width: `${awayPct}%`, background: teamColor(awayName) }}
        />
        <div
          className={styles.fill}
          style={{ width: `${100 - awayPct}%`, background: teamColor(homeName) }}
        />
      </div>
      <span className={styles.label} style={{ color: teamColor(homeName) }}>
        {Math.round(home)}% {homeName}
      </span>
    </div>
  );
}
