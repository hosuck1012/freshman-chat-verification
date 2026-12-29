-- =====================================================================
-- 신입생 단톡방 인증 시스템 - Supabase 데이터베이스 설정
-- Supabase 대시보드 > SQL Editor 에 이 파일 전체를 붙여넣고 Run 하세요.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 1. 테이블
-- ---------------------------------------------------------------------

-- 임원(관리자) 목록: Supabase Auth 에서 만든 계정 중 여기에 등록된 사람만 관리자
create table if not exists public.admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 신입생 인증 신청
create table if not exists public.applications (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(name) between 2 and 20),
  phone         text not null unique check (phone ~ '^01[0-9]{8,9}$'),
  file_path     text,                       -- 합격증 파일 위치 (검토 후 삭제되면 null)
  lookup_code   text not null,              -- 신입생이 결과 조회할 때 쓰는 6자리 코드
  status        text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected')),
  reject_reason text,
  consent_at    timestamptz not null,       -- 개인정보 수집 동의 시각
  created_at    timestamptz not null default now(),
  reviewed_at   timestamptz,
  reviewed_by   uuid references auth.users(id) on delete set null,
  -- 자동 판독 결과
  ai_checked_at timestamptz,                -- 판독 시작 시각 (null 이면 아직 안 함)
  ai_attempts   int not null default 0,     -- 자동 판독 횟수 (재신청 포함)
  ai_passed     boolean,                    -- 모든 조건 통과 여부
  ai_reasons    text[],                     -- 통과 못 한 이유 (임원 화면에 표시)
  ai_extracted  jsonb                       -- 판독한 학교/학과/이름
);

-- 이미 예전 버전 schema.sql 을 실행했다면 컬럼만 추가
alter table public.applications add column if not exists ai_checked_at timestamptz;
alter table public.applications add column if not exists ai_attempts int not null default 0;
alter table public.applications add column if not exists ai_passed boolean;
alter table public.applications add column if not exists ai_reasons text[];
alter table public.applications add column if not exists ai_extracted jsonb;

-- 중복 확인용 사진 지문 (SHA-256, 사진으로 되돌릴 수 없음)
-- 반려되지 않은 신청끼리는 같은 사진 파일을 쓸 수 없음
alter table public.applications add column if not exists file_hash text;
create unique index if not exists applications_file_hash_idx
  on public.applications (file_hash) where file_hash is not null and status <> 'rejected';

create index if not exists applications_status_idx on public.applications (status, created_at);

-- 단톡방 정보와 신청 접수 on/off (행은 딱 1개)
create table if not exists public.settings (
  id         int primary key default 1 check (id = 1),
  chat_link  text,     -- 오픈채팅 링크
  chat_code  text,     -- 오픈채팅 참여코드
  is_open    boolean not null default true,
  auto_approve boolean not null default true,  -- 자동 판독 통과 시 자동 승인
  updated_at timestamptz not null default now()
);
alter table public.settings add column if not exists auto_approve boolean not null default true;
insert into public.settings (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 2. 보안 규칙 (RLS)
--    신입생(로그인 안 한 사람)은 테이블을 직접 읽거나 쓸 수 없고,
--    아래 3번의 함수로만 신청/조회할 수 있습니다.
-- ---------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

alter table public.admins       enable row level security;
alter table public.applications enable row level security;
alter table public.settings     enable row level security;

drop policy if exists "admins: read own row" on public.admins;
create policy "admins: read own row" on public.admins
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "applications: admin only" on public.applications;
create policy "applications: admin only" on public.applications
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "settings: admin only" on public.settings;
create policy "settings: admin only" on public.settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- 3. 신입생용 함수 (로그인 없이 호출 가능)
-- ---------------------------------------------------------------------

-- 헷갈리는 글자(0/O, 1/I/L)를 뺀 6자리 조회 코드 생성
create or replace function public.gen_lookup_code()
returns text
language plpgsql volatile
set search_path = public, extensions
as $$
declare
  chars  text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes  bytea := gen_random_bytes(6);
  result text := '';
  i      int;
begin
  for i in 0..5 loop
    result := result || substr(chars, 1 + (get_byte(bytes, i) % length(chars)), 1);
  end loop;
  return result;
end;
$$;
revoke execute on function public.gen_lookup_code() from public, anon, authenticated;

-- 신청서 제출: 성공하면 조회 코드를 돌려줌
create or replace function public.submit_application(
  p_name text, p_phone text, p_file_path text, p_consent boolean
)
returns text
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_name     text := btrim(coalesce(p_name, ''));
  v_phone    text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_code     text;
  v_existing public.applications%rowtype;
begin
  if not coalesce((select is_open from public.settings where id = 1), false) then
    raise exception 'CLOSED';
  end if;
  if p_consent is not true then
    raise exception 'NO_CONSENT';
  end if;
  if char_length(v_name) not between 2 and 20 then
    raise exception 'BAD_NAME';
  end if;
  if v_phone !~ '^01[0-9]{8,9}$' then
    raise exception 'BAD_PHONE';
  end if;
  -- 파일 이름 형식 확인 + 실제로 업로드되었고 다른 신청에 쓰이지 않은 파일인지 확인
  if p_file_path is null
     or p_file_path !~ '^[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'
     or not exists (select 1 from storage.objects
                    where bucket_id = 'certificates' and name = p_file_path)
     or exists (select 1 from public.applications where file_path = p_file_path) then
    raise exception 'BAD_FILE';
  end if;

  v_code := public.gen_lookup_code();

  select * into v_existing from public.applications where phone = v_phone for update;
  if found then
    -- 반려된 사람만 다시 신청 가능
    if v_existing.status <> 'rejected' then
      raise exception 'DUPLICATE';
    end if;
    update public.applications
       set name = v_name, file_path = p_file_path, lookup_code = v_code,
           status = 'pending', reject_reason = null, consent_at = now(),
           created_at = now(), reviewed_at = null, reviewed_by = null,
           ai_checked_at = null, ai_passed = null, ai_reasons = null, ai_extracted = null,
           file_hash = null
           -- 재신청 전후의 판독 횟수를 유지
     where id = v_existing.id;
  else
    insert into public.applications (name, phone, file_path, lookup_code, consent_at)
    values (v_name, v_phone, p_file_path, v_code, now());
  end if;

  return v_code;
end;
$$;
grant execute on function public.submit_application(text, text, text, boolean) to anon, authenticated;

-- 결과 조회: 전화번호 + 조회 코드가 맞을 때만 결과를 알려줌
-- 승인된 경우에만 단톡방 링크/참여코드를 함께 돌려줌
create or replace function public.check_status(p_phone text, p_code text)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_code  text := upper(btrim(coalesce(p_code, '')));
  v_app   public.applications%rowtype;
  v_set   public.settings%rowtype;
begin
  select * into v_app from public.applications a
   where a.phone = v_phone and a.lookup_code = v_code;
  if not found then
    return json_build_object('found', false);
  end if;

  if v_app.status = 'approved' then
    select * into v_set from public.settings where id = 1;
    return json_build_object(
      'found', true, 'status', v_app.status, 'name', v_app.name,
      'chat_link', v_set.chat_link, 'chat_code', v_set.chat_code
    );
  end if;

  return json_build_object(
    'found', true, 'status', v_app.status, 'name', v_app.name,
    'reject_reason', v_app.reject_reason,
    'ai_checked', v_app.ai_checked_at is not null
  );
end;
$$;
grant execute on function public.check_status(text, text) to anon, authenticated;

-- 지금 신청을 받고 있는지 (신청 페이지 안내용)
create or replace function public.is_accepting()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select is_open from public.settings where id = 1), false);
$$;
grant execute on function public.is_accepting() to anon, authenticated;

grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------------
-- 4. 합격증 파일 저장소 (비공개, 5MB, 이미지/PDF만)
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('certificates', 'certificates', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 누구나 올릴 수는 있지만(덮어쓰기 불가), 보고 지우는 건 임원만
drop policy if exists "certificates: anyone can upload" on storage.objects;
create policy "certificates: anyone can upload" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'certificates');

drop policy if exists "certificates: admin can read" on storage.objects;
create policy "certificates: admin can read" on storage.objects
  for select to authenticated
  using (bucket_id = 'certificates' and public.is_admin());

drop policy if exists "certificates: admin can delete" on storage.objects;
create policy "certificates: admin can delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'certificates' and public.is_admin());

-- ---------------------------------------------------------------------
-- 5. 테이블 권한 (2026-10-30 이후 새 Supabase 프로젝트는 테이블 권한이 자동으로 주어지지 않음)
--    익명(anon) 은 테이블에 직접 접근할 수 없고, 위 RLS 가 임원만 허용합니다.
-- ---------------------------------------------------------------------
grant select on public.admins to authenticated;
grant select, insert, update, delete on public.applications to authenticated;
grant select, insert, update, delete on public.settings to authenticated;
grant all on public.admins, public.applications, public.settings to service_role;
