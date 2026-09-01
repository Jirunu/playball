// @ts-check
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// be/eslint.config.mjs 와 같은 뼈대지만 **완화 규칙을 가져오지 않는다.**
// be 는 no-explicit-any 를 끄고 no-floating-promises·no-unsafe-argument 를 warn 으로
// 낮춰 두었는데, 여기서는 셋 다 켠 채로 위반이 0건이다.
// 이 패키지는 FE·BE·컨트랙트가 함께 쓰는 코드라 소비자보다 엄격한 편이 낫다.
//
// 두 설정을 공통 파일로 뽑지 않은 이유: 실제로 달라야 한다(위 완화 + be 의
// sourceType:'commonjs' · src/generated 무시). 세 번째 패키지가 생기면 그때 뽑는다.
//
// 포맷 검사를 따로 두지 않는 것도 be 와 같다 — eslint-plugin-prettier 가
// prettier/prettier 규칙으로 포맷 위반을 에러로 낸다.
export default tseslint.config(
  {
    // dist 는 tsc 생성물이다. 검사하면 소스와 같은 지적이 두 번 나온다.
    ignores: ['eslint.config.mjs', 'dist/**'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  eslintPluginPrettierRecommended,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // 저장소에 CRLF 와 LF 가 섞여 있다. 줄바꿈으로 싸우지 않는다 (be 와 동일).
      'prettier/prettier': ['error', { endOfLine: 'auto' }],
    },
  },
);
