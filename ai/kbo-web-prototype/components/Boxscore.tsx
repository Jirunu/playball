// kbo-cli(src/render.ts boxscoreLines) 를 테이블로 이식.
import type { RHEB } from "@/lib/kbo/types";
import styles from "./Boxscore.module.css";

export default function Boxscore({
  awayName,
  homeName,
  away,
  home,
}: {
  awayName: string;
  homeName: string;
  away: RHEB;
  home: RHEB;
}) {
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th />
          <th>R</th>
          <th>H</th>
          <th>E</th>
          <th>B</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td className={styles.team}>{awayName}</td>
          <td>{away.r}</td>
          <td>{away.h}</td>
          <td>{away.e}</td>
          <td>{away.b}</td>
        </tr>
        <tr>
          <td className={styles.team}>{homeName}</td>
          <td>{home.r}</td>
          <td>{home.h}</td>
          <td>{home.e}</td>
          <td>{home.b}</td>
        </tr>
      </tbody>
    </table>
  );
}
