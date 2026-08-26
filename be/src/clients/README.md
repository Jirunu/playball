# clients

외부 경계의 포트 + 어댑터: chain / ai / noti.

포트 인터페이스만 공개하고 어댑터 구현체는 **DI 토큰으로만 주입**한다.
`modules/` 와 `indexer/` 에서 `clients/*/adapters/` 를 직접 import 하는 것은 금지다.
정규화(bigint → string 등)는 어댑터 안에서 끝낸다.
