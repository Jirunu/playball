/**
 * @file GpuPort
 * @description NFT 카드 이미지 생성 GPU 서버 연동 포트. 생성 시작과 결과 조회 계약을 정의한다.
 */

/**
 * 생성 작업의 현재 상태 (`ai_api_contract.md` §7-3).
 *
 * ## 🔴 세 갈래가 각각 다른 처리로 간다
 *
 * | | 워커가 하는 일 |
 * |---|---|
 * | `PENDING` | 그대로 둔다. 다음 틱에 다시 묻는다 (상한을 넘겼으면 타임아웃) |
 * | `DONE` | `generatedImage` 를 채우고 `DECIDING` 으로 옮긴다 |
 * | `FAILED` | **재시도하지 않는다.** `FAILED` 로 끝내고 새 사진 업로드로 안내한다 |
 *
 * `FAILED` 를 재시도하지 않는 것은 계약이 정한 것이다 — *"재시도해도 같은 사진이면 또
 * 실패할 가능성이 높은 경우 포함(예: 얼굴 미검출)"*.
 */
export type GpuGenerationResult =
  | { status: 'PENDING' }
  /** `image` 는 `data:image/png;base64,…` 형태다. */
  | { status: 'DONE'; image: string }
  /**
   * `error` 는 **진단용 원문이다. 사용자에게 그대로 보여주는 문구가 아니다**
   * (`ai_api_contract.md` §7-3). 화면 문구는 BE/FE 가 따로 정한다.
   */
  | { status: 'FAILED'; error: string };

/**
 * GPU 가 받는 성별 값 (`ai_api_contract.md` §7-2, S15P21A503-873).
 *
 * ## 🔴 `string` 이 아니라 유니온인 이유
 *
 * {@link GpuPort.startGeneration} 의 인자에 `teamKey` 와 나란히 선다. 둘 다 `string` 이면
 * **바꿔 넣어도 컴파일이 통과하고**, 그 요청은 GPU 에서 400 으로 되돌아온다. 값이 둘뿐이라
 * 유니온으로 적는 비용이 없다.
 *
 * 허용 목록의 **런타임 판정**은 `modules/nft/dto/start-generation.request.dto.ts` 의
 * `NFT_GENDERS` 가 한다 — 이 타입이 그쪽의 타입 근거다.
 */
export type GpuGender = 'male' | 'female';

/**
 * NFT 카드 이미지 생성 GPU 서버 연동 포트 (S15P21A503-759).
 *
 * ## 🔴 왜 두 번 부르나 — 콜백을 쓸 수 없다
 *
 * **EC2 는 80·443 인바운드가 막혀 있어 GPU 서버가 우리를 부를 수 없다**
 * (ADR-0014 §맥락 ④). 생성도 수십 초가 걸려 요청 핸들러 안에서 동기로 끝낼 수 없다.
 * 그래서 계약(§7-1)이 **"시작 요청 → 즉시 `job_id` → BE 가 주기적으로 조회"** 로 정해져
 * 있고, 호출은 **BE → GPU 한 방향으로만** 나간다.
 *
 * ```text
 * startGeneration()  ──▶  202 { job_id }
 * getGeneration()    ──▶  { PENDING }     5초 간격 반복
 * getGeneration()    ──▶  { DONE, image }
 * ```
 *
 * ## ⚠️ 이 포트는 `ai:8000` 이 아니다
 *
 * `AiPort`(경기 정보)와 **완전히 다른 서버**다. 저쪽은 EC2 안의 LLM 파이프라인이고
 * 이쪽은 사용자 사진을 재생성하는 외부 GPU 다 (`ai_api_contract.md` §7 머리말).
 * 타임아웃 성격도 다르다 — 저쪽은 LLM 응답 대기, 이쪽은 **수 MB 전송**이다.
 *
 * ## 재시도를 하지 않는다
 *
 * 언제 다시 부를지는 **워커가 정한다** (`PinataPort` 와 같은 판단). 이 포트는 한 번
 * 부르고 결과나 오류를 그대로 돌려준다.
 */
export interface GpuPort {
  /**
   * 생성을 시작한다. **결과를 기다리지 않는다** — `job_id` 만 받고 끝낸다.
   *
   * @param mintId `nft_mints.id`. GPU 쪽 로그 추적용이고 저장하지 않는다
   * @param imageDataUri 사용자 원본 사진 (`data:image/jpeg;base64,…`)
   * @param teamKey 응원 구단 코드 (`'한화'` · `'LG'` …). 🔴 **어느 구단 유니폼을 입힐지**
   *   정하는 값이라 빠지면 생성이 성립하지 않는다 (S15P21A503-816). 값은
   *   `users.supportedTeam` 이고 `@app/shared` 의 `KBO_TEAMS` 코드와 형식이 같다 —
   *   **변환표가 없다.** GPU 템플릿 파일명 10개와 1:1 로 대조돼 있다
   * @param gender 성별. 🔴 **`teamKey` 와 출처가 다르다** (S15P21A503-873) — 저쪽은
   *   `users.supportedTeam` 을 읽어 오지만 이쪽은 **업로드 요청에서 받는다.** 사용자
   *   테이블에 성별 칸이 없어 저장하지 않고 그 요청 안에서만 쓴다
   * @returns GPU 가 발급한 `job_id`
   * @throws {GpuError} 전송 실패 · 비정상 응답 · 형식 불일치
   */
  startGeneration(
    mintId: bigint,
    imageDataUri: string,
    teamKey: string,
    gender: GpuGender,
  ): Promise<string>;

  /**
   * 생성 상태를 묻는다.
   *
   * @param jobId {@link startGeneration} 이 돌려준 값
   * @throws {GpuError} 전송 실패 · 비정상 응답 · 형식 불일치
   */
  getGeneration(jobId: string): Promise<GpuGenerationResult>;
}

/**
 * GPU 서버 연동 실패.
 *
 * ⚠️ **이 오류는 "생성 실패" 가 아니다.** 생성이 실패한 것은 정상 응답
 * `{ status: 'FAILED' }` 로 온다. 이쪽은 **호출 자체가 안 된 것**(연결·타임아웃·5xx·형식
 * 불일치)이라 일시적일 수 있고, 워커가 다음 틱에 다시 시도한다.
 */
export class GpuError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'GpuError';
  }
}

/** GpuPort DI 토큰 */
export const GPU_PORT = Symbol('GPU_PORT');
