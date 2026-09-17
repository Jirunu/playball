# relayer

사용자 오프체인 서명 베팅을 배치(TxBatch)로 취합하여 블록체인에 대리 제출하는 릴레이어 서비스입니다.

사용자가 가스비를 직접 지불하지 않고 EIP-712 서명만 제출하면, 백엔드 릴레이어가 트랜잭션을 묶어 `PredictionMarket.placeBetBatch`로 일괄 전송함으로써 가스비를 대납하고 온체인 처리 효율을 극대화합니다.

---

![릴레이어 파이프라인 및 배치 라이프사이클](../../../docs/assets/architecture/relayer_pipeline_lifecycle.png)

## 5단계 스케줄링 사이클

릴레이어 스케줄러(`RelayerScheduler`)는 설정된 주기(`RELAYER_POLL_MS`, 기본값 1초)마다 `processBatches` 파이프라인을 실행합니다. 한 틱당 아래 5단계를 순차적으로 수행합니다.

```text
① expireStaleBets              접수 후 장기 방치된 베팅 거절 및 예약 해제
② closeExpiredEvents           화면 마감 시각 도달 이벤트 CLOSED 전이
③ drainClosedEventsBatches     마감 이벤트의 잔여 대기 베팅 즉시 연속 강제 플러시
④ recoverStaleSubmittedBatches  장기 미채굴 SUBMITTED 배치 영수증 확인 및 복구
⑤ planAndSubmitBatch           일반 대기 베팅 배치 편성 및 온체인 전송
```

1. **`expireStaleBets`**: 서명 만료일시가 지나도록 제출되지 못하고 장기 방치된 `QUEUED` 베팅을 `REJECTED`(`failReason = DEADLINE_EXPIRED`)로 처리하고 **잡아 둔 예약을 해제**합니다. 🔴 **증액이 아니다** — 전송된 적이 없으므로 토큰이 나간 적도 없고, 되돌릴 차감도 없습니다. 예약이 풀리면서 가용액이 돌아오는 것입니다.
2. **`closeExpiredEvents`**: 화면 마감 시각(`closesAt - CLOSE_MARGIN_SECONDS`)에 도달한 이벤트를 `CLOSED` 상태로 전이하여 추가 베팅 유입을 차단합니다.
3. **`drainClosedEventsBatches`**: 마감된 이벤트에 걸려 있는 잔여 대기 베팅들은 마감 후 더 이상 들어올 베팅이 없으므로, 배치 크기 임계치(`RELAYER_BATCH_SIZE`)를 기다리지 않고 즉시 연속으로 강제 플러시 제출합니다.
4. **`recoverStaleSubmittedBatches`**: 전송 후 일정 시간 이상 채굴되지 않은 `SUBMITTED` 배치의 영수증을 `relayer-tx` 포트로 조회하여, Revert된 경우 `FAILED`로 전이하고 포함된 베팅들을 **배치에서 떼어 대기열(`QUEUED`)로 환원**합니다. 🔴 **환불이 아니다** — 베팅은 살아 있고 **예약도 그대로 잡혀 있어** 다음 틱에 다시 편성됩니다.
5. **`planAndSubmitBatch`**: 일반 대기 베팅들을 모아 배치 크기(`RELAYER_BATCH_SIZE`)에 도달했거나 최대 대기 시간(`RELAYER_MAX_WAIT_MS`)을 초과한 경우 새 배치를 생성하고 온체인으로 전송합니다.

---

## 배치 상태 머신

배치(`TxBatch`)는 아래 상태 머신에 따라 엄격히 전이됩니다.

```text
[ 대기열 QUEUED 베팅들 ]
          │
          ▼
     ┌──────────┐
     │ BUILDING │ ── (서버 크래시 시 부팅 복구) ──> 베팅 대기열 환원
     └────┬─────┘
          │ placeBetBatch() 전송 성공 (txHash 발급)
          ▼
    ┌───────────┐
    │ SUBMITTED │
    └─────┬─────┘
          ├──────────────────────────┐
          │ 체인 정상 채굴             │ Revert 또는 장기 실패
          ▼                          ▼
    ┌───────────┐              ┌──────────┐
    │ CONFIRMED │              │  FAILED  │ (배치 실패 / 대기열 환원)
    └───────────┘              └──────────┘
```

| 상태 | 설명 | 전이 조건 |
|---|---|---|
| `BUILDING` | 베팅들을 모아 배치를 생성하고 트랜잭션 전송을 준비 중인 상태 | 베팅 대기열에서 추출되어 배치 레코드가 생성됨 |
| `SUBMITTED` | RPC 노드로 `placeBetBatch` 트랜잭션 전송이 완료되어 `txHash`가 할당된 상태 | 체인 노드 브로드캐스트 성공 |
| `CONFIRMED` | 온체인 블록에 정상 채굴 완료된 상태 | 인덱서가 이벤트를 적재하거나 복구기가 영수증 성공(status 1) 확인 |
| `FAILED` | 온체인 Revert 또는 네트워크 영구 오류로 전송이 실패한 상태 | 복구기가 영수증 Revert(status 0) 확인 또는 전송 불가 오류 |

---

## 서버 부팅 시 복구 원칙

서버가 비정상 종료(크래시, 배포 재기동 등)되었을 때, 트랜잭션 전송 전에 `BUILDING` 상태로 멈춘 고아 배치가 존재할 수 있습니다.

- `RelayerScheduler.onModuleInit()` 시점에 `recoverBuildingBatchesOnBoot()`를 가장 먼저 실행합니다.
- `BUILDING` 상태의 배치를 즉시 해체하고, 해당 배치에 묶여 있던 베팅 항목들을 다시 대기 상태(`QUEUED`)로 안전하게 환원시킵니다.
- `SUBMITTED` 배치는 체인 노드에 이미 날아갔을 가능성이 있으므로 건드리지 않고, 정기 복구기(`recoverStaleSubmittedBatches`)가 온체인 영수증을 확인한 후 확정 또는 실패로 처리합니다.

---

## 인덱서와의 경계 (단일 쓰기 원칙)

릴레이어는 [ADR-0002](../../../docs/adr/0002-indexer-single-writer.md)의 단일 쓰기 원칙을 철저히 준수합니다.

- **릴레이어의 책임**: 온체인 트랜잭션 전송과 배치 상태(`relayer_batches` / `TxBatch`) 관리만 담당합니다.
- **인덱서의 책임**: 실제 베팅 체결(`MATCHED`), 온체인 거절(`REJECTED`), 유저 포인트 잔액 차감, 이벤트 선택지별 누적 금액 등 **온체인 유래 원장 DB 쓰기는 오직 인덱서(`indexer/`)만이 수행합니다.**
- 릴레이어는 베팅이 온체인에서 실제로 성공할지 실패할지 예단하지 않으며, 인덱서가 체인의 `BetPlaced` / `BetRejected` 로그를 처리할 때 원장이 최종 갱신됩니다.
