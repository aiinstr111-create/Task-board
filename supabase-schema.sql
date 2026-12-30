-- TASK BOARD v1.5: shared workspace, role-based access and invitation codes.
-- Run this entire script in Supabase SQL Editor. Existing v1.4 tables are upgraded.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.workspaces (
 id uuid primary key default gen_random_uuid(), name text not null default 'Спільна дошка', created_by uuid not null references auth.users(id) on delete cascade, created_at timestamptz not null default now()
);
create table if not exists public.workspace_members (
 workspace_id uuid not null references public.workspaces(id) on delete cascade, user_id uuid not null references auth.users(id) on delete cascade, role text not null default 'member' check(role in ('admin','member')), joined_at timestamptz not null default now(), primary key(workspace_id,user_id)
);
create table if not exists public.workspace_invites (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade, code_hash text not null unique, created_by uuid not null references auth.users(id) on delete cascade, expires_at timestamptz not null default now()+interval '7 days', used_at timestamptz, revoked_at timestamptz, created_at timestamptz not null default now()
);

-- Create the base application tables before applying workspace upgrades.
-- IDs are text so the app can store its generated IDs without type conversion.
create table if not exists public.tasks (
 id text primary key,
 user_id uuid references auth.users(id) on delete cascade,
 title text not null default '',
 description text not null default '',
 status text not null default 'new',
 priority text not null default 'normal',
 assignee text not null default '',
 deadline text,
 comment text not null default '',
 checklist jsonb not null default '[]'::jsonb,
 status_before_checklist text,
 archived boolean not null default false,
 updated_at timestamptz not null default now(),
 created_at timestamptz not null default now()
);

create table if not exists public.people (
 id text primary key,
 user_id uuid references auth.users(id) on delete cascade,
 callsign text not null default '',
 status text not null default 'available',
 dayoff_from text,
 dayoff_to text,
 leave_from text,
 leave_to text,
 archived boolean not null default false,
 updated_at timestamptz not null default now(),
 created_at timestamptz not null default now()
);

-- Upgrade existing personal tables to workspace scope.
alter table public.tasks add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.tasks add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.people add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.people add column if not exists created_by uuid references auth.users(id) on delete set null;

create or replace function public.ensure_my_workspace() returns uuid language plpgsql security definer set search_path=public,auth as $$
declare wid uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select workspace_id into wid from public.workspace_members where user_id=auth.uid() order by joined_at limit 1;
 if wid is null then
  insert into public.workspaces(name,created_by) values('Спільна дошка',auth.uid()) returning id into wid;
  insert into public.workspace_members(workspace_id,user_id,role) values(wid,auth.uid(),'admin');
  update public.tasks set workspace_id=wid,created_by=auth.uid() where user_id=auth.uid() and workspace_id is null;
  update public.people set workspace_id=wid,created_by=auth.uid() where user_id=auth.uid() and workspace_id is null;
 end if;
 return wid;
end $$;

create or replace function public.create_workspace_invite() returns jsonb language plpgsql security definer set search_path=public,auth as $$
declare wid uuid; tok text; iid uuid;
begin
 select workspace_id into wid from public.workspace_members where user_id=auth.uid() and role='admin' order by joined_at limit 1;
 if wid is null then raise exception 'Only workspace admins can create invitations'; end if;
 tok:=upper(substr(encode(extensions.gen_random_bytes(8),'hex'),1,16));
 insert into public.workspace_invites(workspace_id,code_hash,created_by) values(wid,encode(extensions.digest(tok,'sha256'),'hex'),auth.uid()) returning id into iid;
 return jsonb_build_object('id',iid,'code',tok,'expires_at',now()+interval '7 days');
end $$;

create or replace function public.accept_workspace_invite(p_code text) returns uuid language plpgsql security definer set search_path=public,auth as $$
declare inv public.workspace_invites%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into inv from public.workspace_invites where code_hash=encode(extensions.digest(upper(trim(p_code)),'sha256'),'hex') and revoked_at is null and used_at is null and expires_at>now() for update;
 if inv.id is null then raise exception 'Код недійсний, використаний або прострочений'; end if;
 insert into public.workspace_members(workspace_id,user_id,role) values(inv.workspace_id,auth.uid(),'member') on conflict do nothing;
 update public.workspace_invites set used_at=now() where id=inv.id;
 return inv.workspace_id;
end $$;

create or replace function public.list_workspace_members() returns table(user_id uuid,email text,role text,joined_at timestamptz) language sql security definer set search_path=public,auth as $$
 select m.user_id,u.email,m.role,m.joined_at from public.workspace_members m join auth.users u on u.id=m.user_id
 where m.workspace_id in (select workspace_id from public.workspace_members where user_id=auth.uid() and role='admin') order by m.joined_at;
$$;
create or replace function public.revoke_workspace_member(p_user_id uuid) returns void language plpgsql security definer set search_path=public,auth as $$
declare wid uuid;
begin
 select workspace_id into wid from public.workspace_members where user_id=auth.uid() and role='admin' limit 1;
 if wid is null then raise exception 'Admin only'; end if;
 if p_user_id=auth.uid() then raise exception 'Cannot revoke your own admin access'; end if;
 delete from public.workspace_members where workspace_id=wid and user_id=p_user_id;
end $$;
create or replace function public.list_workspace_invites() returns table(id uuid,expires_at timestamptz,used_at timestamptz,revoked_at timestamptz,created_at timestamptz) language sql security definer set search_path=public,auth as $$
 select i.id,i.expires_at,i.used_at,i.revoked_at,i.created_at from public.workspace_invites i where i.workspace_id in (select workspace_id from public.workspace_members where user_id=auth.uid() and role='admin') order by i.created_at desc;
$$;
create or replace function public.revoke_workspace_invite(p_invite_id uuid) returns void language plpgsql security definer set search_path=public,auth as $$
declare wid uuid;
begin
 select workspace_id into wid from public.workspace_members where user_id=auth.uid() and role='admin' limit 1;
 if wid is null then raise exception 'Admin only'; end if;
 update public.workspace_invites set revoked_at=now() where id=p_invite_id and workspace_id=wid and used_at is null;
end $$;

-- SECURITY DEFINER helpers avoid recursive RLS checks on workspace_members.
create or replace function public.is_workspace_member(p_workspace uuid) returns boolean language sql stable security definer set search_path=public,auth as $$
 select exists(select 1 from public.workspace_members where workspace_id=p_workspace and user_id=auth.uid());
$$;
create or replace function public.is_workspace_admin(p_workspace uuid) returns boolean language sql stable security definer set search_path=public,auth as $$
 select exists(select 1 from public.workspace_members where workspace_id=p_workspace and user_id=auth.uid() and role='admin');
$$;
revoke all on function public.is_workspace_member(uuid) from public,anon;
revoke all on function public.is_workspace_admin(uuid) from public,anon;
grant execute on function public.is_workspace_member(uuid) to authenticated;
grant execute on function public.is_workspace_admin(uuid) to authenticated;

-- Membership-based access policies. Only workspace members can read/write shared rows.
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.tasks enable row level security;
alter table public.people enable row level security;
drop policy if exists "workspace members can view workspace" on public.workspaces;
create policy "workspace members can view workspace" on public.workspaces for select to authenticated using(public.is_workspace_member(id));
drop policy if exists "members can view membership" on public.workspace_members;
create policy "members can view membership" on public.workspace_members for select to authenticated using(public.is_workspace_member(workspace_members.workspace_id));
drop policy if exists "members access tasks" on public.tasks;
drop policy if exists "Users manage own tasks" on public.tasks;
create policy "members access tasks" on public.tasks for all to authenticated using(public.is_workspace_member(tasks.workspace_id)) with check(public.is_workspace_member(tasks.workspace_id));
drop policy if exists "members access people" on public.people;
drop policy if exists "Users manage own people" on public.people;
create policy "members access people" on public.people for all to authenticated using(public.is_workspace_member(people.workspace_id)) with check(public.is_workspace_member(people.workspace_id));
revoke all on public.workspace_invites from anon,authenticated;
grant select on public.workspaces,public.workspace_members,public.tasks,public.people to authenticated;
grant insert,update,delete on public.tasks,public.people to authenticated;
revoke all on function public.ensure_my_workspace() from public,anon;
revoke all on function public.create_workspace_invite() from public,anon;
revoke all on function public.accept_workspace_invite(text) from public,anon;
revoke all on function public.list_workspace_members() from public,anon;
revoke all on function public.revoke_workspace_member(uuid) from public,anon;
revoke all on function public.list_workspace_invites() from public,anon;
revoke all on function public.revoke_workspace_invite(uuid) from public,anon;
grant execute on function public.ensure_my_workspace() to authenticated;
grant execute on function public.create_workspace_invite() to authenticated;
grant execute on function public.accept_workspace_invite(text) to authenticated;
grant execute on function public.list_workspace_members() to authenticated;
grant execute on function public.revoke_workspace_member(uuid) to authenticated;
grant execute on function public.list_workspace_invites() to authenticated;
grant execute on function public.revoke_workspace_invite(uuid) to authenticated;
create index if not exists tasks_workspace_updated_idx on public.tasks(workspace_id,updated_at desc);
create index if not exists people_workspace_updated_idx on public.people(workspace_id,updated_at desc);


-- v1.6: administrator-managed callsign accounts.
create table if not exists public.member_profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 callsign text not null,
 internal_email text not null,
 created_at timestamptz not null default now(),
 unique(workspace_id,callsign), unique(internal_email)
);
alter table public.member_profiles enable row level security;
drop policy if exists "admins manage member profiles" on public.member_profiles;
create policy "admins manage member profiles" on public.member_profiles for select to authenticated using(public.is_workspace_admin(workspace_id));
revoke all on public.member_profiles from anon,authenticated;
grant select on public.member_profiles to authenticated;

create or replace function public.list_workspace_members()
returns table(user_id uuid,email text,callsign text,role text,joined_at timestamptz)
language sql security definer set search_path=public,auth as $$
 select m.user_id,u.email,coalesce(p.callsign,u.raw_user_meta_data->>'callsign','') as callsign,m.role,m.joined_at
 from public.workspace_members m join auth.users u on u.id=m.user_id
 left join public.member_profiles p on p.user_id=m.user_id and p.workspace_id=m.workspace_id
 where m.workspace_id in (select workspace_id from public.workspace_members where user_id=auth.uid() and role='admin') order by m.joined_at;
$$;

-- Attach an account created manually in Authentication -> Users.
-- The Edge Function performs the privileged lookup and then calls this RPC.
create or replace function public.admin_attach_member(p_user_id uuid,p_callsign text,p_internal_email text)
returns void language plpgsql security definer set search_path=public,auth as $$
declare wid uuid;
begin
 select workspace_id into wid from public.workspace_members where user_id=auth.uid() and role='admin' order by joined_at limit 1;
 if wid is null then raise exception 'Лише адміністратор може додавати учасників'; end if;
 if p_user_id=auth.uid() then raise exception 'Не можна додати власний акаунт повторно'; end if;
 if length(trim(p_callsign))<2 or length(trim(p_callsign))>40 then raise exception 'Некоректний позивний'; end if;
 insert into public.workspace_members(workspace_id,user_id,role) values(wid,p_user_id,'member') on conflict(workspace_id,user_id) do update set role='member';
 insert into public.member_profiles(user_id,workspace_id,callsign,internal_email) values(p_user_id,wid,trim(p_callsign),lower(trim(p_internal_email)))
 on conflict(user_id) do update set workspace_id=excluded.workspace_id,callsign=excluded.callsign,internal_email=excluded.internal_email;
end $$;
revoke all on function public.admin_attach_member(uuid,text,text) from public,anon;
grant execute on function public.admin_attach_member(uuid,text,text) to authenticated;


-- One-time bootstrap for the very first administrator created in Authentication -> Users.
create or replace function public.bootstrap_first_admin(p_user_id uuid,p_callsign text,p_email text)
returns uuid language plpgsql security definer set search_path=public,auth as $$
declare wid uuid; existing_role text;
begin
 if not exists(select 1 from auth.users where id=p_user_id and lower(email)=lower(p_email)) then raise exception 'Користувача або email не знайдено'; end if;
 if length(trim(p_callsign))<2 or length(trim(p_callsign))>40 then raise exception 'Некоректний позивний'; end if;
 select workspace_id,role into wid,existing_role from public.workspace_members where user_id=p_user_id order by joined_at limit 1;
 if wid is not null and existing_role<>'admin' then raise exception 'Цей акаунт не є адміністратором'; end if;
 if wid is null then
  if exists(select 1 from public.workspace_members) then raise exception 'У базі вже є інший робочий простір; призначте його адміністратора'; end if;
  insert into public.workspaces(name,created_by) values('Спільна дошка',p_user_id) returning id into wid;
  insert into public.workspace_members(workspace_id,user_id,role) values(wid,p_user_id,'admin');
 end if;
 insert into public.member_profiles(user_id,workspace_id,callsign,internal_email) values(p_user_id,wid,trim(p_callsign),lower(trim(p_email)))
 on conflict(user_id) do update set workspace_id=excluded.workspace_id,callsign=excluded.callsign,internal_email=excluded.internal_email;
 return wid;
end $$;
revoke all on function public.bootstrap_first_admin(uuid,text,text) from public,anon,authenticated;

create unique index if not exists member_profiles_callsign_global_idx on public.member_profiles(lower(callsign));

-- TASK BOARD v1.8: enable database change events for cross-device live sync.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'tasks'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.tasks;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'people'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.people;
  END IF;
END $$;

-- TASK BOARD v2.4 checklist columns for existing installations
alter table public.tasks add column if not exists checklist jsonb not null default '[]'::jsonb;
alter table public.tasks add column if not exists status_before_checklist text;
