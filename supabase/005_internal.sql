-- 005: 사내 업무 탭 (board='in'), 비엠아이티는 못 보게
alter table public.requests add column if not exists board text not null default 'bmit';
alter table public.requests add column if not exists seq bigint;
update public.requests set seq = no where seq is null;

create or replace function public.set_req_seq() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.board not in ('bmit','in') then raise exception 'bad board'; end if;
  if new.board = 'in' and public.my_side() is distinct from '우리' then raise exception 'not allowed'; end if;
  if new.seq is null then
    perform pg_advisory_xact_lock(hashtext('req_seq_' || new.board));
    select coalesce(max(seq),0)+1 into new.seq from requests where board = new.board;
  end if;
  return new;
end $$;
create or replace trigger trg_req_seq before insert on public.requests for each row execute function public.set_req_seq();

-- 읽기·쓰기 권한: 비엠아이티는 board='bmit' 이고 숨김 아닌 것만
alter policy r_read on public.requests using (is_member() and (my_side() = '우리' or (not hidden and board = 'bmit')));
alter policy r_upd on public.requests using (is_member() and (my_side() = '우리' or (not hidden and board = 'bmit')))
  with check (is_member() and (my_side() = '우리' or (not hidden and board = 'bmit')));
alter policy r_ins on public.requests with check (is_member() and (my_side() = '우리' or (not hidden and board = 'bmit')));

-- 첨부: 비엠아이티는 비엠아이티 요청 폴더만
alter policy bmit_att_read on storage.objects using (bucket_id = 'attachments' and is_member() and (
  my_side() = '우리' or exists (select 1 from public.requests r where r.id::text = split_part(name, '/', 1) and r.board = 'bmit' and not r.hidden)));

-- 카톡 알림(비엠아이티단톡방)은 board='bmit' 만, 번호는 seq
create or replace function public.notify_on_request() returns trigger language plpgsql security definer set search_path=public as $$
declare ch text[] := '{}';
begin
  if coalesce(new.hidden,false) or new.board <> 'bmit' then return new; end if;
  if tg_op='INSERT' or (tg_op='UPDATE' and coalesce(old.hidden,false)) then
    insert into notify_log(kind,request_id,no,title,who,body)
    values ('새 요청',new.id,new.seq,new.title,
      coalesce((select name from members where email=new.created_by), new.requester, ''),
      left(coalesce(new.description,''),200));
    return new;
  end if;
  if new.status is distinct from old.status then ch := ch || ('상태 '||coalesce(old.status,'-')||' → '||coalesce(new.status,'-')); end if;
  if new.assignee is distinct from old.assignee then ch := ch || ('담당 '||coalesce(nullif(new.assignee,''),'없음')); end if;
  if new.due_at is distinct from old.due_at then ch := ch || ('기한 '||coalesce(new.due_at::text,'없음')); end if;
  if new.priority is distinct from old.priority then ch := ch || ('우선순위 '||coalesce(new.priority,'-')); end if;
  if new.title is distinct from old.title then ch := ch || '제목 변경'::text; end if;
  if new.description is distinct from old.description then ch := ch || '상세 내용 변경'::text; end if;
  if coalesce(array_length(new.files,1),0)+coalesce(array_length(new.images_before,1),0)+coalesce(array_length(new.images_after,1),0)
     > coalesce(array_length(old.files,1),0)+coalesce(array_length(old.images_before,1),0)+coalesce(array_length(old.images_after,1),0)
     then ch := ch || '첨부 추가'::text; end if;
  if array_length(ch,1) > 0 then
    insert into notify_log(kind,request_id,no,title,who,body)
    values ('수정',new.id,new.seq,new.title, coalesce((select name from members where email=new.updated_by), ''), array_to_string(ch,', '));
  end if;
  return new;
end $$;

create or replace function public.notify_on_comment() returns trigger language plpgsql security definer set search_path=public as $$
declare r record;
begin
  select id,seq,title,hidden,board into r from requests where id=new.request_id;
  if r.id is null or coalesce(r.hidden,false) or r.board <> 'bmit' then return new; end if;
  insert into notify_log(kind,request_id,no,title,who,body)
  values ('새 대화',r.id,r.seq,r.title,
    trim(coalesce(new.author_name,'')||' '||case when new.side='BMIT' then '(비엠아이티)' else '' end),
    case when coalesce(new.body,'')<>'' then left(new.body,200)
         when coalesce(array_length(new.images,1),0)>0 then '(사진)' else '(첨부파일)' end);
  return new;
end $$;
