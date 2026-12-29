# 2027학년도 신입생 단톡방 인증

신입생이 합격증을 제출하고 휴대폰 번호와 조회 코드로 인증 결과를 확인하는 학생회 프로젝트입니다.

- `index.html` — 인증 신청과 결과 조회. 브라우저에서 직접 열 수 있으며 접수와 조회에는 인터넷 연결이 필요합니다.
- `admin.html` — 학생회 임원의 신청 검토와 접수 설정. 프로젝트 폴더를 정적 웹 서버로 열어 사용합니다.
- `supabase/schema.sql` — 신청 테이블, 비공개 파일 저장소, 접수·조회 함수 및 접근 정책.
- `supabase/functions/verify-certificate/index.ts` — 합격증에서 정보를 추출하고 신청 정보와 대조하는 서버 함수.

신청 화면의 공개 Supabase 설정은 `index.html`에, 관리자 화면의 설정은 `js/config.js`에 있습니다. 학교·학과 판독 기준은 서버의 `TARGET_UNIVERSITY`, `TARGET_DEPARTMENTS`에서 설정합니다. 현재 소스의 기본 학과명은 AI로봇학과입니다.

AI 판독에 사용하는 `ANTHROPIC_API_KEY`는 Supabase Edge Function의 비밀 설정에 보관합니다. 학생 합격증과 신청자 명단은 저장소에 커밋하지 않습니다.
