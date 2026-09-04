// kbo-cli(src/widgets.ts lineupRows) 를 HTML 테이블로 이식.
import type { LineupSlot } from "@/lib/kbo/types";
import styles from "./LineupTable.module.css";

export default function LineupTable({
  teamName,
  slots,
  currentBatterPcode,
}: {
  teamName: string;
  slots: LineupSlot[];
  currentBatterPcode: string | null;
}) {
  if (slots.length === 0) return null;
  return (
    <div className={styles.wrap}>
      <div className={styles.title}>{teamName} 타순</div>
      <table className={styles.table}>
        <tbody>
          {slots.map((s) => {
            const isCurrent = currentBatterPcode != null && s.pcode === currentBatterPcode;
            return (
              <tr key={s.batOrder} className={isCurrent ? styles.current : undefined}>
                <td className={styles.marker}>{isCurrent ? "▸" : ""}</td>
                <td className={styles.order}>{s.batOrder}</td>
                <td className={styles.pos}>{s.pos}</td>
                <td className={styles.name}>{s.name}</td>
                <td className={styles.avg}>{s.todayAvg ?? "-"}</td>
                <td className={styles.hitAb}>{s.hitAb ?? ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
