# 2027학년도 신입생 단톡방 인증

신입생은 `index.html`에서 합격증을 제출하고 조회 코드로 결과를 확인합니다. 학생회는 `admin.html`에서 검토 대기 사유와 원본을 열어 승인·반려할 수 있습니다.

## 판독 기준

서버가 신청서에 연결된 원본을 읽습니다. 한국어·영어 Tesseract 모델은 OCR 서버에 설치하며 건당 외부 모델 API 호출은 없습니다. 이미지의 회전 정보를 적용하고 비율을 유지해 크기를 맞춘 뒤, 페이지 전체에서 성명·모집단위 등의 표제와 값을 찾습니다. PDF 한 장은 이미지로 변환해서 같은 방식으로 읽습니다.

자동 승인을 켠 경우에도 제목과 발급 학교, 성명, 정확한 학과명, 대상 학년도 및 명시적인 합격 문장이 모두 일치해야 합니다. 필수 글자의 획 경계가 흐리거나 인식 신뢰도가 낮으면 원본을 보존하고 검토 대기로 둡니다. IT계열, 동명이인, 중복 파일, 여러 장의 PDF, OCR 오류 및 서버 혼잡도 검토 대상입니다. 이 검사는 문서 내용을 대조하며 학교 발급 기록의 진위 확인은 별도입니다.

## 배포

1. `ocr/`를 Docker 빌드 컨텍스트로 사용합니다. 저장소 루트에서 `docker build -t freshman-ocr ./ocr`로 빌드합니다. 실행 시 비밀 환경 변수 `OCR_TOKEN`에 32자 이상의 무작위 값을 넣고 HTTPS 뒤에서 포트 8080을 연결합니다. OCR 서비스에는 Supabase 관리자 키가 필요하지 않습니다.
2. Supabase Edge Function의 비밀 설정에 같은 `OCR_TOKEN`과 HTTPS 주소 `OCR_URL`(경로 `/read` 포함)을 등록합니다. `TARGET_YEAR`, `TARGET_UNIVERSITY`, `TARGET_DEPARTMENTS`의 기본값은 각각 `2027`, `세종대학교`, `콘텐츠소프트웨어학과`입니다. 기존 프로젝트에 이전 학과 설정이 있으면 갱신하세요. 학과 별칭은 쉼표로 구분하며 IT계열은 항상 검토합니다.
3. 기존 프로젝트에 `supabase functions deploy verify-certificate --no-verify-jwt`로 함수를 배포합니다. 기존 신청과 접수·조회 RPC 및 관리자 검토 화면을 그대로 사용합니다. 신규 DB는 `supabase/schema.sql`로 초기화합니다.
4. `index.html`과 관리자 정적 파일(`admin.html`, `css/`, `js/`)을 배포합니다. 신청 화면의 공개 Supabase 설정은 `index.html`, 관리자 화면은 `js/config.js`에 있습니다. 새 신청 화면은 OCR 전용 요청 형식을 사용합니다. 이전 함수만 배포된 동안 새 화면의 신청은 수동 검토 대기 상태로 남습니다.

## 로컬 검증

Node.js 22 이상과 한글 글꼴을 설치한 환경에서 `ocr/`로 이동해 `npm ci`, `npm test`를 실행합니다. 테스트는 가상 이름으로 합격증을 생성하고 두 가지 크기와 여백, 흐림, IT계열, 연도·이름 불일치, 수동 승인 모드를 검사합니다. 글꼴 경로와 Pango 글꼴 이름은 `TEST_FONT`, `TEST_FONT_FAMILY`로 지정할 수 있습니다(예: 맑은 고딕 파일과 `Malgun Gothic 28`). PDF 처리에는 Poppler의 `pdfinfo`와 `pdftoppm`이 필요하며 Docker 이미지에 포함돼 있습니다.
