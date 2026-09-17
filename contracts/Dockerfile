# Hardhat 로컬 노드 이미지 (chainId 31337).
#
# 빌드 컨텍스트는 `contracts/` 가 아니라 **저장소 루트**다.
# pnpm 워크스페이스의 락파일(pnpm-lock.yaml)이 루트에만 있어서,
# 컨텍스트를 contracts/ 로 잡으면 버전을 고정할 방법이 없기 때문이다.
#   infra/docker-compose.yml 의 chain 서비스 참고:
#     build: { context: .., dockerfile: contracts/Dockerfile }
#
# 로컬 개발 전용이다. 테스트넷·운영에 쓰라고 만든 이미지가 아니다.
FROM node:22-alpine

# corepack 이 packageManager 필드를 읽어 pnpm 버전을 맞춰 준다.
# 필드는 루트 package.json 에만 있다 — corepack 은 현재 디렉터리에서 위로 올라가며
# 찾으므로, 아래 (3) 이 /repo/contracts 로 옮겨 간 뒤에도 같은 값을 쓴다.
RUN corepack enable

WORKDIR /repo

# (1) 매니페스트와 락파일 먼저.
#     소스가 바뀌어도 의존성이 그대로면 아래 install 레이어가 캐시에 맞는다.
#
#     be/ · fe/ 매니페스트까지 복사하는 이유:
#     pnpm 은 --filter 를 줘도 워크스페이스 전체를 락파일과 대조하므로,
#     빠진 매니페스트가 많을수록 --frozen-lockfile 이 불일치로 떨어질 여지가 커진다.
#
#     ⚠️ "하나라도 없으면 실패한다" 는 아니다 — packages/shared/package.json 은
#     여기서 복사하지 않는데도 설치가 통과한다 (S15P21A503-543 감사 §7-2 재현 확인).
#     그러니 이 목록은 보증이 아니라 안전 여유다. 설치가 깨지면 여기부터 의심한다.
#     (packages/test-vectors 는 package.json 이 없어 워크스페이스 프로젝트가 아니다.)
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY be/package.json        be/
COPY fe/package.json        fe/
COPY contracts/package.json contracts/

# (2) contracts 와 그 의존성만 설치한다. be/fe 의존성은 받지 않는다.
#     --frozen-lockfile: 락파일과 어긋나면 조용히 새로 해석하지 않고 빌드를 실패시킨다.
#     이 컨테이너의 존재 이유가 "호스트의 pnpm chain:node 와 같은 체인"이므로
#     hardhat 버전이 호스트와 달라지는 상황을 막아야 한다.
RUN pnpm install --frozen-lockfile --filter contracts...

# (3) 소스 복사 후 컴파일.
#     `hardhat node` 는 기동 직전에 컴파일을 한 번 하는데 그때 solc 를 네트워크에서 받는다.
#     빌드 시점에 미리 받아 두면 컨테이너 기동이 빠르고 오프라인에서도 뜬다.
COPY contracts/ contracts/
WORKDIR /repo/contracts
RUN pnpm exec hardhat compile

EXPOSE 8545

# 티켓 S15P21A503-32 의 완료 기준을 그대로 옮긴 헬스체크다.
# eth_chainId 가 0x7a69(=31337) 를 돌려줘야 healthy 로 본다.
# Node 22 에는 전역 fetch 가 있어 wget/curl 없이 JSON-RPC 를 쏠 수 있다.
HEALTHCHECK --interval=10s --timeout=5s --start-period=40s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8545',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_chainId',params:[]})}).then(r=>r.json()).then(j=>process.exit(j.result==='0x7a69'?0:1)).catch(()=>process.exit(1))"]

# --hostname 0.0.0.0 이 핵심이다.
# hardhat 기본값은 127.0.0.1 이라 컨테이너 안에서만 열리고,
# 포트를 매핑해도 호스트에서 접속되지 않는다.
#
# pnpm 을 거치지 않고 hardhat 바이너리를 exec 형식으로 직접 띄운다.
# 중간 셸·래퍼 프로세스가 없어야 SIGTERM 이 hardhat 까지 곧장 간다.
# (compose 의 init: true 가 PID 1 시그널 전달을 맡는다.)
CMD ["node_modules/.bin/hardhat", "node", "--hostname", "0.0.0.0", "--port", "8545"]
