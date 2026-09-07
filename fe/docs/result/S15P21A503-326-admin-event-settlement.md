# S15P21A503-326 관리자 결과 확정 화면 구현 결과

- 티켓: [S15P21A503-326](https://ssafy.atlassian.net/browse/S15P21A503-326)
- 브랜치: `feature/S15P21A503-326-admin-event-settlement` (현재 기준 커밋에서 생성)
- 계획서: [docs/plan/S15P21A503-326-admin-event-settlement.md](../plan/S15P21A503-326-admin-event-settlement.md)
- 결과: 마감 이벤트의 단일 승자 선택, 최종 확인, 목업 확정 요청과 반영 대기 안내를 구현했다.

## 구조

```text
betting-events/
├─ model/types.ts                         확정 요청·응답 모델
├─ adapters/bettingEventsAdapter.ts       확정 port 추가
├─ adapters/mockBettingEventsAdapter.ts  목업 검증·중복 방지
├─ adapters/httpBettingEventsAdapter.ts  실제 계약 미정 안내
├─ components/AdminBettingEventCard.tsx  선택·확인·요청 화면
└─ index.ts                               모델 공개 진입점
```

관리자 목록은 최신 `betting-events` 카드 흐름을 유지한다. `CLOSED` 카드에만 결과 확정 영역이 나타나며, 다른 상태는 기존 이벤트 카드만 렌더링한다.

## 구현 내용

- 라디오 입력으로 이벤트 선택지 하나만 승자로 선택할 수 있다.
- `다음` 단계에서 요청을 보내지 않고, 이벤트 번호·제목·승자·되돌릴 수 없음 문구를 다시 보여준다.
- 최종 확인 버튼에서만 adapter의 `settle`을 한 번 호출한다. 제출 잠금과 disabled 상태로 연속 클릭을 막는다.
- 목업 adapter는 이벤트 존재 여부, `CLOSED` 상태, 선택지 소속, 이벤트별 중복 요청을 확인한다.
- 접수 성공 후 바로 `SETTLED`로 바꾸지 않고 서버 관리자 지갑 및 인덱서 반영 대기를 안내한다.
- 확정 API 계약이 아직 없어 HTTP adapter는 임의 endpoint를 호출하지 않고 준비되지 않았다는 오류를 반환한다.
- API 문서에 목업과 서버 서명 원칙을 추가했다.

## 검증 결과

- `git diff --check`: 통과
- `pnpm --filter fe lint`: 실행 불가 — `node_modules`가 없어 `oxlint`를 찾지 못함
- `pnpm --filter fe typecheck`: 실행 불가 — `node_modules`가 없어 `tsc`를 찾지 못함
- `pnpm fe:build` (저장소 루트): 실행 시작 후 `@app/shared` 빌드의 `tsc` 단계에서 중단 — `node_modules`가 없어 `tsc`를 찾지 못함
- pnpm 명령의 첫 실행은 workspace 루트 임시 파일 쓰기 권한 오류로 중단되었고, 권한 상승 후 재시도해 의존성 미설치 상태를 확인했다.

## 남은 위험

- S15P21A503-191의 실제 확정 API 경로·요청 본문·응답 계약이 확정되면 HTTP adapter와 API parser를 구현해야 한다.
- 현재 관리자 route guard는 임시 허용 상태이므로 실제 관리자 권한 보장은 백엔드 인증과 함께 연결해야 한다.
- 인덱서 반영 전 목록은 계속 `CLOSED` 목업 데이터로 보인다. 실제 목록 갱신과 상태 전이는 백엔드 연동 범위다.
- 의존성 미설치로 린트·타입체크·프로덕션 빌드를 완료하지 못했다.
