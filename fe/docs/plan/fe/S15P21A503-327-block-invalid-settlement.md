# S15P21A503-327 확정 불가 상태 이벤트의 요청 차단

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-327
- 제목: [FE] 확정 불가 상태 이벤트의 요청 차단
- 담당: 이현우
- 에픽: S15P21A503-94 ([DEV] 1.5 관리자가 결과를 확정한다.)
- 스토리: S15P21A503-136
- 예정 브랜치: feature/S15P21A503-327-block-invalid-settlement
- 현재: 326번 확정 화면 커밋 85949c1의 파일을 현재 worktree에 반영했다. 공용 Git 메타데이터 잠금 권한으로 브랜치 생성·merge ref 갱신은 불가능했다.
- 단계: 구현 완료 및 검증 결과 정리.

## 완료 기준

`CLOSED` 가 아닌 이벤트는 결과 확정 진입을 막는다. 컨트랙트가 거부하는 요청을 화면에서 먼저 걸러 관리자가 가스를 태우지 않게 한다.

`OPEN`·`SETTLED`·`CANCELLED` 이벤트에는 확정 버튼이 노출되지 않는다. 목록을 열어둔 사이 상태가 바뀌어 서버가 거절하면 그 사유를 화면에 남긴다. 프론트 시각 계산이 서버 status 를 덮지 않는다 — status 를 1차 기준으로 쓰고 시각 계산은 폴백이다.

## 배경과 현재 상태

326번은 `features/betting-events`에 관리자 확정 카드와 `settle` adapter를 추가했다. 이 티켓은 해당 카드가 `CLOSED` 외 상태에서 요청 UI를 만들지 않도록 하고, 요청 직전에도 상태를 확인하는 범위를 담당한다.

현재 API 파서는 status를 필수로 검증하고 서버 값을 그대로 보존한다. 상태값은 `OPEN`, `CLOSED`, `SETTLED`, `CANCELLED`다. 시간으로 상태를 덮어쓰지 않는다.

## 파일별 계획 및 구현

1. `src/features/betting-events/model/types.ts`: 서버 status가 CLOSED인지 판별하는 순수 로직과 차단 문구를 둔다. `closeTime`으로 상태를 재계산하지 않는다.
2. `components/AdminBettingEventCard.tsx`: CLOSED일 때만 확정 버튼과 확인 단계를 렌더링하고, 제출 직전에도 동일 조건을 검사한다.
3. `adapters/mockBettingEventsAdapter.ts`: 서버 상태가 CLOSED가 아니면 확정 요청을 거절하고 동일한 도메인 사유를 반환한다.
4. `src/app/routes.tsx`와 `src/app/routePaths.ts`: 병합된 326번 관리자 이벤트 화면을 실제 관리자 라우트에 연결한다.

## 검증

| 단계 | 확인 방법 |
|---|---|
| 상태별 버튼 | CLOSED만 노출, OPEN·SETTLED·CANCELLED는 미노출 |
| 시간 불일치 | 서버 status를 기준으로 처리하며 closeTime으로 재계산하지 않음 |
| 직접 제출 | CLOSED 외 상태에서 요청 함수 호출 0회 |
| 상태 변경 경쟁 | 서버가 거절하면 `ApiError.message`를 alert로 표시하고 성공 처리하지 않음 |
| 정적 검사 | pnpm --filter fe lint 및 pnpm --filter fe typecheck를 시도 |

초기 실행은 의존성 디렉터리 부재로 막혔지만, 기존 lockfile 기준 의존성을 복원한 뒤 `pnpm --filter fe lint`와 `pnpm fe:build`를 통과했다.

## 범위 제외

328번 요청 진행 및 인덱서 반영 대기, 329번 취소 화면, BE·컨트랙트 변경, 신규 의존성 추가는 포함하지 않는다. 커밋·push·MR은 별도 요청 절차를 따른다.

## 남은 위험

- 실제 확정 API는 326번에서 HTTP adapter가 `NOT_IMPLEMENTED`를 반환하도록 남아 있다. 실서버 연결 시에도 상태 오류와 서버 거절 사유가 화면에 보존되는지 확인해야 한다.
- FE 상태 검사는 서버·컨트랙트 검증을 대체하지 않는다.
