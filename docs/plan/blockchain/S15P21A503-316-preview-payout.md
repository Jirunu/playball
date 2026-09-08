# S15P21A503-316 — 현재 풀 기준 팀별 예상 배당률 조회 (계획)

- 티켓: [S15P21A503-316](https://ssafy.atlassian.net/browse/S15P21A503-316)
- 제목: [블록체인] 현재 풀 기준 팀별 예상 배당률 조회 함수 구현
- 브랜치: `feature/S15P21A503-316-preview-payout`
- 담당: 이정태
- 상위 에픽: 기존 계획서 기준 [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93). 현재 Jira 조회 응답에는 parent 필드가 없어 재확인하지 못했다.
- 승인: 사용자가 팀별 현재 배당률로 요구사항을 정정하고 티켓·문서 수정 및 구현 진행을 요청했다.

## 완료 기준 (수정한 티켓 원문)

amount·개인 payout 반환을 제거하고 (available, netPool, optionPool) 계약·ABI·공용 벡터·문서를 갱신한다. 양 팀 조회, 미참여자 조회, 추가 베팅 후 배당률 변화, 수수료·정수 내림, 빈 풀·잘못된 입력·종결 상태, 동일 풀 기준 정산 산식 일치 테스트를 통과한다. 산정 불가는 (false, 0, 0)이며 취소·정산 후 패배 선택지는 기존 정책대로 산정 불가다.

## 배경과 현재 상태

사용자는 이벤트의 각 팀에 현재 몇 배의 배당이 형성됐는지 알고 싶다. 기존 미커밋 구현 `previewPayout(eventId, optionIndex, amount)`는 개인 체결 금액을 요구해 이 용도에 맞지 않았다. 개인 수령액 0 내림 여부도 팀 배당률의 산정 조건이 아니다.

서버 상세 API는 DB 풀로 `options[].oddsBp`를 계산하지만 목록 API에는 배당률이 없다. 이 작업은 컨트랙트 조회 계약을 바로잡는다. 서버가 이 값을 소비하는 코드는 후속 연동에서 구현해야 한다.

## 반환 계약

```solidity
function previewOdds(uint256 eventId, uint8 optionIndex)
    external view
    returns (bool available, uint256 netPool, uint256 optionPool);
```

- `netPool = totalPool - _rake(totalPool, optionPool)`로 기존 정산 수수료를 재사용한다.
- 서버 표시값: `oddsBp = floor(netPool * 10000 / optionPool)`. 원금 포함이며 10000이 1배다.
- 입력 금액·지갑·서명이 필요 없다. 현재 온체인에 반영된 풀을 읽으며 추가 금액을 가정하지 않는다.
- 없는 이벤트·선택지, 취소, 정산 후 패배 선택지, 빈 선택지 풀, 순풀 0은 `(false, 0, 0)`이다.
- `false`는 산정 불가만 뜻한다. 숫자 0 통일로 원인을 구분할 수 없으며 호출자는 숫자를 사용하지 않는다.
- `available`은 개인 수령 가능 여부가 아니다. 정산 후 패배 팀의 과거 배당률은 기존 정책대로 제공하지 않는다.
- OPEN은 마감 후 정산 전에도 조회 가능하다. 베팅이 추가되면 배당률이 변한다.

## 변경 파일

| 파일 | 작업 |
|---|---|
| `contracts/contracts/PredictionMarket.sol` | previewPayout을 previewOdds로 교체, amount·payout 제거 |
| `contracts/test/PredictionMarket.ts` | ABI 계약 및 팀별 조회·풀 변화·정산 산식 테스트 수정 |
| `contracts/abi/PredictionMarket.json` | export-abi로 재생성 |
| `packages/test-vectors/payout/preview.json` | 팀별 배당률 중심 정답표로 변경 |
| `contracts/README.md`, `packages/test-vectors/README.md` | 새 계약과 사용 범위 반영 |
| 계획서·결과 문서 | 새 요구사항·검증·서버 연동 안내 반영 |

## 검증

1. ABI 내보내기 → 컴파일 및 커밋 ABI 대조.
2. 컨트랙트 전체 테스트 → 양 팀·미참여자·추가 베팅 변화·빈 풀·종결 상태·수수료 내림 검증.
3. 공용 정산 벡터 → 순풀/선택지 풀에서 파생한 금액과 실제 Claimed 금액 대조.
4. 최종 lint·typecheck 각 1회 → 변경 후 회귀 확인.

## 범위와 후속 연동

개인 예상 수령액, 신규 베팅 시뮬레이션, 서버·FE 코드 변경, 재배포는 포함하지 않는다. 기존 브랜치와 문서 경로는 유지한다.

서버는 DB 이벤트 ID를 온체인 ID로 매핑하고 각 optionIndex를 같은 blockTag로 조회해야 한다. available이 true일 때만 BigInt로 oddsBp를 계산하고 문자열로 직렬화한다. false는 기존 센티널 "0" 및 화면 `—`로 표현하되, RPC 실패를 산정 불가로 숨기지 않는다. 목록에도 배당률을 표시하려면 목록 응답에 options[].oddsBp를 추가해야 한다. DB의 QUEUED 금액은 이 온체인 값에 포함되지 않는다.

## 결정 사항

개인 금액 없이 팀별 배당률 분자·분모를 제공한다. 반환 순서는 available 우선이다. 취소 및 정산 후 패배 선택지 정책은 유지한다. 커밋·push·MR은 별도 승인 단계다.
