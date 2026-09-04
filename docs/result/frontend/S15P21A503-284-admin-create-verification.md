# S15P21A503-284 관리자 생성 흐름 수동 검증 결과

| 항목 | 내용 |
| --- | --- |
| 티켓 | [S15P21A503-284](https://ssafy.atlassian.net/browse/S15P21A503-284) — [FE] 관리자 생성 흐름 수동 검증 기록 |
| 브랜치 | `feature/S15P21A503-284-admin-create-verification` |
| 계획서 | [`docs/plan/fe/S15P21A503-284-admin-create-verification.md`](../../plan/fe/S15P21A503-284-admin-create-verification.md) |
| 결과 | mock·HTTP 생성 흐름의 성공/검증 실패와 HTTP 네트워크 실패·권한 없음 경로를 로컬 환경에서 확인했다. |

## 1. 검증 구조

로컬 Postgres(5442), BE(3000), FE(5173)를 사용했다. FE 환경은 검증 중 `VITE_BETTING_EVENTS_ADAPTER`와 `VITE_AUTH_ADAPTER`를 항상 같은 값으로 전환하고 서버를 재기동했다. BE는 `CHAIN_ADAPTER=mock`, `CHAIN_CONFIRMATIONS=0`, `CLOSE_MARGIN_SECONDS=15`으로 실행했다.

생성 요청은 체인 전송 응답만 받고, 목록 반영은 인덱서 결합 뒤에 발생한다. 따라서 아래 세 관찰을 분리했다.

```
생성 폼 → POST 생성 → 성공 화면(txHash)
                     └→ 목록에는 즉시 미반영
                     └→ mock 체인에서는 결합 로그가 없어 목록 반영 없음
```

## 2. 확인 결과

| 경로 | mock | HTTP (`CHAIN_ADAPTER=mock`) | 결과 |
| --- | --- | --- | --- |
| 정상 생성 | 유효 입력으로 합성 txHash와 성공 안내 확인 | 관리자 시드 계정으로 실제 `POST` 성공, 실제 txHash와 성공 안내 확인 | 통과 |
| 목록 미반영 | 고정 목록 4건 유지 | 생성 직후 목록 4건 유지 | 통과 — mock 체인에서는 의도적으로 인덱서 결합이 없다 |
| 클라이언트 검증 실패 | 빈 폼 제출 시 제목·선택지·시각·금액 오류와 제목 포커스 확인 | 같은 FE 검증 규칙 사용 | 통과 |
| 어댑터 실패 훅 | 유효 입력 + `ERROR` 접두 제목에서 “이벤트를 생성하지 못했습니다.” 표시, 입력 유지 | 해당 훅은 mock 전용 | 통과 |
| 네트워크 실패 | 해당 없음 — mock은 HTTP 요청을 만들지 않는다 | 폼을 로드한 뒤 BE를 중지해 실제 `NETWORK_ERROR`; “서버에 연결할 수 없습니다.”, 입력 유지, 버튼 재활성화 | 통과 |
| 권한 없음 | 일반 mock 사용자로 `/admin/events` 직접 진입 시 “관리자만 접근할 수 있습니다.” | 일반 시드 사용자로 `/admin/events` 직접 진입 시 같은 안내, 동일 사용자 토큰의 `GET /api/v1/admin/betting-events`는 403 | 통과 |

관리자 목록의 HTTP 응답은 시드 이벤트 4건을 표시했고, 생성 후에도 새 검증 이벤트는 즉시 보이지 않았다. 성공 화면은 이벤트 번호를 추측하지 않고 txHash와 반영 지연 안내만 보였다.

## 3. 실행한 환경 명령

```powershell
pnpm install --frozen-lockfile
pnpm --filter be exec prisma migrate deploy
pnpm generate
pnpm build
pnpm seed
pnpm dev
pnpm fe:dev
```

새 워크트리에는 의존성이 없어 설치가 필요했다. 시드는 공용 패키지 산출물이 없으면 실행되지 않아 `pnpm build` 뒤에 수행했다. 린트·typecheck·build 검증은 이번 변경이 결과/계획 문서와 gitignore된 로컬 환경 파일뿐이라 실행하지 않았다. `pnpm fe:dev`가 공용 패키지 빌드를 수행했다.

## 4. 남은 위험 · 하지 않은 것

- `/admin/events/pending`은 S15P21A503-235 범위라 보조 확인 대상으로만 계획했다. 이번 티켓 완료 기준의 필수 조건으로 삼지 않았다.
- 실제 체인/RPC 인덱서 결합 후 목록 반영은 확인하지 않았다. 로컬 mock 체인은 이벤트 로그를 내보내지 않아 생성 건이 목록에 반영되지 않는 것이 정상이다. 확인하려면 SETUP §9의 로컬 체인 기동·배포, `CHAIN_ADAPTER=rpc`, 배포 주소, `CHAIN_CONFIRMATIONS=0`이 필요하다.
- 1분 미만 pending 미노출과 10분 이상 `실패 가능` 경계는 `-235` 화면의 범위이며 이번 결과에 성공 근거로 쓰지 않았다.
- mock의 네트워크 실패는 정의상 HTTP 요청이 없으므로 주입하지 않았다. 제품 코드나 mock 어댑터에 임시 분기를 추가하지 않았다.
- 실제 BE의 400 검증 응답은 UI의 선행 검증이 POST를 막아 재현하지 않았다. mock의 합의된 오류 훅은 400 `INVALID_REQUEST` 표시를 확인했다.

## 5. 작업 트리

추적 대상 변경은 계획서와 이 결과 문서다. `be/.env`, `fe/.env`, `node_modules/`, Prisma 생성물은 로컬 검증 산출물이며 gitignore 대상이다. 커밋·push·MR은 하지 않았다.
