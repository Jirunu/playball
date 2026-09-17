/**
 * 개인정보 수집·이용 동의서 본문 (S15P21A503-726).
 *
 * 🔴 **이 글을 고치면 `@app/shared` 의 `CONSENT_VERSIONS.PRIVACY_COLLECTION` 을 같은 MR
 * 에서 함께 올려야 한다.** 본문만 바뀌고 상수가 그대로면 DB 에는 *"2026-09-17 판에 동의"*
 * 라고 남는데 그 판의 글이 이미 다른 글이다 — **기록이 조용히 거짓말을 한다.** 오류도
 * 경고도 나지 않고, 막아 주는 장치가 없다 (S15P21A503-722 결과 문서 §5-4).
 *
 * 마크다운이 아니라 TSX 인 이유: 저장소에 마크다운 렌더러가 없고, 그것 하나 때문에 의존성을
 * 늘리지 않는다. TSX 로 쓰면 제목·표가 의미 있는 태그로 나가고 디자인 토큰을 그대로 쓴다.
 */

const SECTION = 'space-y-2'
const HEADING = 'text-body font-medium'
const BODY = 'text-body-sm break-words text-n-500'
const CELL = 'border border-n-100 px-3 py-2 text-left align-top'

export default function PrivacyConsentText() {
  return (
    <div className="space-y-5">
      <p className={BODY}>
        PlayBall(이하 &quot;서비스&quot;)은 회원가입 및 서비스 제공을 위해 아래와 같이
        개인정보를 수집·이용합니다. 내용을 확인하신 후 동의 여부를 결정해 주세요.
      </p>

      <section className={SECTION}>
        <h4 className={HEADING}>1. 수집하는 항목</h4>
        <p className={BODY}>필수 항목</p>
        {/* 표는 좁은 화면에서 가로 스크롤한다. 줄바꿈으로 뭉개는 것보다 읽힌다. */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr>
                <th className={`${CELL} font-medium`} scope="col">
                  항목
                </th>
                <th className={`${CELL} font-medium`} scope="col">
                  수집 이유
                </th>
              </tr>
            </thead>
            <tbody className="text-n-500">
              <tr>
                <th className={CELL} scope="row">
                  아이디
                </th>
                <td className={CELL}>로그인 식별</td>
              </tr>
              <tr>
                <th className={CELL} scope="row">
                  비밀번호
                </th>
                <td className={CELL}>본인 확인 (복호화할 수 없는 형태로 저장합니다)</td>
              </tr>
              <tr>
                <th className={CELL} scope="row">
                  닉네임
                </th>
                <td className={CELL}>서비스 안에서 표시되는 이름</td>
              </tr>
              <tr>
                <th className={CELL} scope="row">
                  이메일
                </th>
                <td className={CELL}>계정 확인 및 공지</td>
              </tr>
              <tr>
                <th className={CELL} scope="row">
                  전화번호
                </th>
                <td className={CELL}>계정 확인</td>
              </tr>
              <tr>
                <th className={CELL} scope="row">
                  지갑 주소
                </th>
                <td className={CELL}>포인트 충전·인출과 블록체인 기록 연결</td>
              </tr>
            </tbody>
          </table>
        </div>

        <p className={BODY}>
          선택 항목: <strong>응원 구단</strong> (관심 경기 위주의 화면 구성). 입력하지 않아도
          서비스를 모두 이용할 수 있습니다.
        </p>
        <p className={BODY}>
          서비스 이용 과정에서 참여 내역, 포인트·마일리지 잔액과 거래 기록, 블록체인 트랜잭션
          해시가 자동으로 생성되어 저장됩니다.
        </p>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>2. 이용 목적</h4>
        <ul className={`${BODY} list-disc space-y-1 pl-5`}>
          <li>회원 식별과 로그인, 중복 가입 방지</li>
          <li>예측 참여·정산·포인트 충전 및 인출 처리</li>
          <li>마일리지 적립과 응모 이벤트 운영</li>
          <li>서비스 운영에 관한 공지 전달</li>
          <li>부정 이용 확인과 대응</li>
        </ul>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>3. 보유 및 이용 기간</h4>
        <p className={BODY}>
          회원 탈퇴 시까지 보유하며, 탈퇴 요청을 받으면 지체 없이 파기합니다. 다만 아래 5번에
          적힌 블록체인 기록은 기술적으로 삭제할 수 없습니다.
        </p>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>4. 제3자 제공과 처리위탁</h4>
        <p className={BODY}>
          수집한 개인정보를 제3자에게 제공하지 않습니다. 서비스 운영에 필요한 범위에서 클라우드
          인프라를 이용하며, 그 밖의 처리위탁은 없습니다.
        </p>
      </section>

      <section className={SECTION}>
        {/*
          🔴 이 절이 이 동의서에서 가장 중요하다. 다른 서비스와 다른 점이고, 동의 시점에
          알리지 않으면 나중에 "지워 달라" 는 요청에 답할 수 없다.
        */}
        <h4 className={HEADING}>5. 블록체인에 기록되는 정보는 삭제할 수 없습니다</h4>
        <p className={BODY}>
          이 서비스는 예측 참여와 정산을 블록체인(Polygon Amoy 테스트넷)에 기록합니다.
          블록체인은 누구나 열람할 수 있고 한 번 기록된 내용을 지우거나 고칠 수 없는 구조입니다.
        </p>
        <p className={BODY}>
          <strong>지갑 주소와 참여·정산 기록은 회원 탈퇴 후에도 블록체인에 남습니다.</strong>{' '}
          서비스의 데이터베이스에서는 지우지만 블록체인에서는 지울 수 없습니다. 이 점을
          이해하신 후 동의해 주세요.
        </p>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>6. 동의를 거부할 권리</h4>
        <p className={BODY}>
          개인정보 수집·이용에 동의하지 않을 수 있습니다. 다만 필수 항목에 동의하지 않으면
          회원가입과 서비스 이용이 불가능합니다. 선택 항목은 동의하지 않아도 가입할 수 있습니다.
        </p>
      </section>

      <section className={SECTION}>
        <h4 className={HEADING}>7. 문의</h4>
        <p className={BODY}>
          개인정보의 열람·정정·삭제 요청은 아래로 연락해 주세요.
          <br />
          담당: 이현우 · 연락처: teammate@example.invalid
        </p>
      </section>

      <p className={BODY}>
        본 서비스는 SSAFY 교육 과정에서 만든 프로젝트입니다. 실제 금전 거래가 이루어지지
        않으며, 포인트는 무상으로 지급되는 테스트 재화입니다.
      </p>
    </div>
  )
}
