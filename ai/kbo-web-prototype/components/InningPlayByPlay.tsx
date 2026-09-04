"use client";

// 이닝별 중계 — 실제 네이버 스포츠 문자중계처럼 1회~N회를 가로로 나열한 탭으로 골라
// 그 이닝의 초/말 플레이를 보여준다.
import { useState } from "react";
import type { InningPlayGroup } from "@/lib/kbo/types";
import styles from "./InningPlayByPlay.module.css";

const HALF_LABEL: Record<InningPlayGroup["topBottom"], string> = { top: "초", bottom: "말" };

export default function InningPlayByPlay({
  inningPlays,
  currentInning,
}: {
  inningPlays: InningPlayGroup[];
  currentInning: number;
}) {
  const byInning = new Map<number, InningPlayGroup[]>();
  for (const g of inningPlays) {
    const list = byInning.get(g.inning) ?? [];
    list.push(g);
    byInning.set(g.inning, list);
  }
  const innings = [...byInning.keys()].sort((a, b) => a - b); // 1회 → N회

  const [selected, setSelected] = useState(currentInning);

  if (innings.length === 0) return null;

  const activeInning = innings.includes(selected) ? selected : innings[innings.length - 1]!;
  const halves = (byInning.get(activeInning) ?? []).sort((a, b) => (a.topBottom === "top" ? -1 : 1));

  return (
    <div className={styles.wrap}>
      <div className={styles.title}>이닝 중계</div>
      <div className={styles.tabs}>
        {innings.map((inn) => (
          <button
            key={inn}
            type="button"
            className={inn === activeInning ? `${styles.tab} ${styles.tabActive}` : styles.tab}
            onClick={() => setSelected(inn)}
            aria-pressed={inn === activeInning}
          >
            {inn}회
          </button>
        ))}
      </div>
      <div className={styles.halves}>
        {halves.map((h) => (
          <div key={h.topBottom} className={styles.half}>
            <div className={styles.halfLabel}>{HALF_LABEL[h.topBottom]}</div>
            <ul>
              {h.texts.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
