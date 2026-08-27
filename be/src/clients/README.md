# clients

외부 경계의 포트 + 어댑터.

포트 인터페이스만 공개하고 어댑터 구현체는 **DI 토큰으로만 주입**한다.
`modules/` 와 `indexer/` 에서 `clients/*/adapters/` 를 직접 import 하는 것은 금지다.
정규화는 어댑터 안에서 끝낸다 — `uint256` → 10진수 string, `bytes32` → 0x hex.

| 포트 | 상태 | 어댑터 |
|---|---|---|
| `chain` | 있음 | `mock` · `rpc` |
| `ai` | 없음 | 부를 쪽이 생기면 만든다 |
| `noti` | 없음 | 같음 |

**부를 쪽이 없는 포트는 만들지 않는다.** 규칙 4 를 라이브러리뿐 아니라 포트에도 적용한다.
`AI_ADAPTER` · `NOTI_ADAPTER` env 자리는 이미 있으므로, 필요해지면 배선만 하면 된다.
