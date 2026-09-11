import * as http from 'node:http';
import * as net from 'node:net';
import { JsonRpcProvider } from 'ethers';
import {
  DEFAULT_READ_RPC_OPTIONS,
  DEFAULT_WRITE_RPC_OPTIONS,
  createRpcConnection,
} from './rpc-connection';

/**
 * RPC 연결의 타임아웃·재시도 상한 (S15P21A503-455, 감사 CHN-08).
 *
 * ## ethers 기본값이 사실상의 정책이었다
 *
 * `utils/fetch.js` 의 `#timeout = 300000` · `MAX_ATTEMPTS = 12` 다. 아무도 고른 적이 없는
 * 값인데, 타임아웃이 `JsonRpcApiProviderOptions` 가 아니라 `FetchRequest` 에 있어서 URL 을
 * 문자열로 넘기면 **손댈 방법 자체가 없었다.**
 *
 * ## `timeout` 은 재시도 전체의 마감시각이다
 *
 * `send()` 진입 시 `expires = getTime() + timeout` 을 한 번 계산하고 모든 재시도가 그
 * 마감을 공유한다. 그래서 이 값 하나가 *"한 RPC 호출이 재시도까지 포함해 최대 얼마"* 를
 * 정한다 — 완료 기준의 *"설정한 시간 안에 빠져나오는지"* 가 이 성질로 성립한다.
 */

/** ethers 가 아무도 안 정했을 때 쓰는 값. 이 둘에서 벗어났는지가 이 티켓의 핵심이다. */
const ETHERS_DEFAULT_TIMEOUT_MS = 300_000;
const ETHERS_DEFAULT_MAX_ATTEMPTS = 12;

describe('createRpcConnection', () => {
  const URL = 'http://127.0.0.1:8545';

  it('준 타임아웃이 그대로 실린다', () => {
    const request = createRpcConnection(URL, {
      timeoutMs: 7_000,
      maxAttempts: 2,
    });

    expect(request.timeout).toBe(7_000);
    expect(request.url).toBe(URL);
  });

  /**
   * 🔴 **이 단정이 이 티켓의 존재 이유다.** 값을 설정하지 않으면 5분이 정책이 되고,
   * 정체된 노드 하나가 워커 틱을 그만큼 붙잡는다 — 인덱서 폴링 주기가 3초인데.
   */
  it('🔴 ethers 기본값 300초를 쓰지 않는다', () => {
    for (const options of [
      DEFAULT_READ_RPC_OPTIONS,
      DEFAULT_WRITE_RPC_OPTIONS,
    ]) {
      expect(createRpcConnection(URL, options).timeout).not.toBe(
        ETHERS_DEFAULT_TIMEOUT_MS,
      );
      expect(options.maxAttempts).toBeLessThan(ETHERS_DEFAULT_MAX_ATTEMPTS);
    }
  });

  /**
   * 🔴 **읽기와 쓰기는 성격이 다르다** (계획서 Q1·Q2).
   *
   * 짧은 타임아웃은 읽기에서 순수한 이득이다 — 실패해도 다음 틱이 다시 읽으면 그만이다.
   * **쓰기는 다르다.** 전송 중 타임아웃은 *"실패"* 가 아니라 **"갔는지 모른다"** 이고,
   * 그 값은 `RESTORE_ON`·`FAIL_LEDGER_ON` 어디에도 없어 원장 줄이 미결로 남아 복구
   * 루틴을 기다린다. 짧게 잡으면 **"느린 성공"을 "모르는 상태"로 바꾼다.**
   *
   * 재시도도 갈린다 — 쓰기에서 같은 서명본을 다시 보내는 것은 이 저장소가 여러 번 덴
   * 자리다(`mintRawTx` 의 이중 민팅 주석, 479 논스 겹침). **재전송은 원장을 보고
   * 판단하는 복구 루틴의 일**이지 HTTP 계층이 몰래 할 일이 아니다.
   */
  it('🔴 쓰기가 읽기보다 관대하고, 쓰기는 재시도하지 않는다', () => {
    expect(DEFAULT_WRITE_RPC_OPTIONS.timeoutMs).toBeGreaterThan(
      DEFAULT_READ_RPC_OPTIONS.timeoutMs,
    );
    expect(DEFAULT_WRITE_RPC_OPTIONS.maxAttempts).toBe(1);
    expect(DEFAULT_READ_RPC_OPTIONS.maxAttempts).toBeGreaterThan(1);
  });
});

/**
 * 🔴 **재시도 상한이 실제로 요청 횟수를 묶는가** (S15P21A503-455).
 *
 * `FetchRequest` 는 throttle 설정을 읽는 게터를 주지 않는다. 그래서 *"값을 넣었다"* 를
 * 단정할 수 없고 **행동으로 확인해야 한다** — ethers 는 `429` 응답에만 재시도하므로
 * (`fetch.js` 의 `else if (response.statusCode === 429)`) 429 만 주는 서버에 물려 요청
 * 수를 센다.
 *
 * 이 테스트가 없으면 `setThrottleParams` 를 지워도 아무도 모른다.
 */
describe('🔴 재시도 상한 실측 (S15P21A503-455)', () => {
  let server: http.Server;
  let url: string;
  let hits = 0;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      hits += 1;
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end('{"error":"too many requests"}');
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as net.AddressInfo;
    url = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  beforeEach(() => {
    hits = 0;
  });

  async function callWith(maxAttempts: number): Promise<void> {
    const provider = new JsonRpcProvider(
      createRpcConnection(url, { timeoutMs: 5_000, maxAttempts }),
      31337,
      { staticNetwork: true },
    );
    await expect(provider.getBlockNumber()).rejects.toThrow();
    provider.destroy();
  }

  it('🔴 maxAttempts 1 이면 한 번만 보낸다 — 쓰기 경로의 기본값이다', async () => {
    await callWith(1);

    expect(hits).toBe(1);
  });

  it('상한을 올리면 그만큼만 보낸다 — ethers 기본 12 가 아니다', async () => {
    await callWith(3);

    expect(hits).toBe(3);
  }, 15_000);
});

/**
 * 🔴 **완료 기준** — *"응답하지 않는 노드를 물렸을 때 설정한 시간 안에 빠져나오는지"*.
 *
 * 목으로는 *"값이 실렸다"* 까지만 보인다. 실제로 그 시간에 끊기는지는 **응답을 주지 않는
 * 소켓**에 물려 봐야 안다.
 *
 * ⚠️ 실제로 기다리는 테스트라 타임아웃을 아주 짧게(150ms) 주입해 테스트 시간을 묶는다.
 */
describe('🔴 응답 없는 노드 실측 (S15P21A503-455)', () => {
  let server: net.Server;
  let url: string;

  /**
   * ⚠️ **열린 소켓을 직접 들고 있다가 끊어야 한다.**
   *
   * 이 서버는 응답을 주지 않으므로 연결이 끝나지 않는다. `server.close()` 는 기존 연결이
   * 끝나기를 **기다리기만 해서** 영원히 반환하지 않고, jest 가 종료하지 못한다.
   * (처음에 이걸 빼먹어 테스트는 4건 다 통과했는데 프로세스가 안 끝났다.)
   */
  const sockets: net.Socket[] = [];

  beforeAll(async () => {
    // 연결은 받아 주되 HTTP 응답을 **영원히 주지 않는다**. 정체된 노드가 이 모양이다.
    server = net.createServer((socket) => {
      sockets.push(socket);
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address() as net.AddressInfo;
    url = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it('🔴 5분이 아니라 설정한 시간 안에 TIMEOUT 으로 끊긴다', async () => {
    const provider = new JsonRpcProvider(
      createRpcConnection(url, { timeoutMs: 150, maxAttempts: 1 }),
      31337,
      { staticNetwork: true },
    );

    const startedAt = Date.now();
    await expect(provider.getBlockNumber()).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
    const elapsed = Date.now() - startedAt;

    // 설정값보다 일찍 끊기면 다른 이유로 실패한 것이다.
    expect(elapsed).toBeGreaterThanOrEqual(140);
    // 요점은 이쪽이다 — 5분이 아니다.
    expect(elapsed).toBeLessThan(3_000);

    provider.destroy();
  }, 10_000);
});
