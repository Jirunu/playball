# [S15P21A503-282] 생성 폼 종목 야구 고정 표시 결과

- **티켓**: [S15P21A503-282](https://ssafy.atlassian.net/browse/S15P21A503-282)
- **브랜치**: `feature/S15P21A503-282-fixed-baseball-category`
- **계획서**: [`docs/plan/fe/S15P21A503-282-fixed-baseball-category.md`](../../plan/fe/S15P21A503-282-fixed-baseball-category.md)
- **결과 요약**: 생성 폼의 단일 종목 셀렉트를 키보드 초점을 받지 않는 `종목 / 야구` 정적 정보로 교체했다. 생성 요청의 `category: 'KBO'`와 확장 대비 상수는 유지했다.

## 1. 구조

```text
AdminEventCreate
├─ EMPTY_FORM.category = 'KBO'       유지
├─ 종목 select                       제거
├─ 종목 / 야구 dl                    추가
└─ toCreateRequest(form).category    유지

model/types.ts
└─ EVENT_CATEGORIES                  유지
```

이 변경은 표시 컨트롤만 정적 정보로 바꾼다. `KBO`는 API의 식별값이고 `야구`는 관리자에게 보이는 한글 표기다.
`EVENT_CATEGORIES`는 종목이 늘었을 때 셀렉트를 복원할 수 있도록 남겼다.

## 2. 변경 내용

### `fe/src/features/betting-events/components/AdminEventCreate.tsx`

- `EVENT_CATEGORIES` import와 단일 option을 렌더링하던 `<select>`를 제거했다.
- `<dl>` 안에 `dt` `종목`, `dd` `야구`를 두어 라벨과 값의 의미 관계를 유지했다.
- 정적 정보이므로 input/select/disabled control을 사용하지 않아 탭 순서와 선택 가능하다는 인상을 제거했다.
- 더 이상 오류를 만들지 않는 `category`를 `FIELD_ORDER`에서 제거했다.
- `EMPTY_FORM.category: 'KBO'`, `BettingEventForm` 타입, `toCreateRequest()`의 category 전달은 변경하지 않았다.

## 3. 범위 확인

- `model/types.ts`의 `EVENT_CATEGORIES = [{ value: 'KBO', label: 'KBO' }]`와 feature 재export가 남아 있음을 확인했다.
- S15P21A503-235 pending 모델과 파서는 category를 다루지 않으며 변경하지 않았다.
- API·adapter·라우트·권한 가드·buttonStyles·협업 가이드는 변경하지 않았다.
- `git diff --check`이 통과했다.

## 4. 검증 결과

| 검증 | 결과 | 세부 내용 |
|---|---|---|
| `git diff --check` | 통과 | 공백 오류 없음 |
| 정적 검색 | 통과 | 생성 컴포넌트에 `event-category`, `<select>`, `EVENT_CATEGORIES` 사용이 없고 `category: 'KBO'` 초기값이 남음 |
| `pnpm --filter fe lint` | 실행 실패 | `node_modules`가 없어 `oxlint` 실행 파일을 찾지 못함 |
| `pnpm --filter fe typecheck` | 실행 실패 | `node_modules`가 없어 `tsc` 실행 파일을 찾지 못함 |
| `pnpm --filter fe dev` | 실행 실패 | 같은 이유로 `vite` 실행 파일을 찾지 못함 |

각 lint와 typecheck는 규칙에 따라 한 번씩만 실행했다. 새 의존성 설치는 승인 없이 수행하지 않았다.

## 5. 남은 위험과 후속 확인

- 의존성 설치 후 `/admin/events/new`에서 `종목 / 야구`가 보이고 select/combobox가 없으며, Tab 키가 종목 표시를 건너뛰는지 확인해야 한다.
- mock 생성 요청에서 category가 `KBO`인지 네트워크 요청으로 확인해야 한다. 현재 코드 경로상 `EMPTY_FORM`과 `toCreateRequest()`가 이 값을 그대로 유지하지만, 실행 환경에서는 아직 검증하지 못했다.
- 브라우저 확인, lint, typecheck가 끝나기 전에는 MR 생성 조건을 충족했다고 볼 수 없다.
