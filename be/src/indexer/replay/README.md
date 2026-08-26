# indexer/replay

프로젝션 전체 재구축(`pnpm replay`).

프로젝션 truncate → `chain_events` 를 `(blockNumber, logIndex)` 순으로 스트리밍 →
**폴러와 동일한 HANDLERS 를 재실행** → 커서 복원.

같은 핸들러를 공유한다는 성질이 깨지면 replay 는 거짓말을 하게 된다.
