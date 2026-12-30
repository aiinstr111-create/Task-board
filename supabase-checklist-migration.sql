-- TASK BOARD v2.4: checklist items on tasks
-- Run once in Supabase SQL Editor before deploying this version.
alter table public.tasks add column if not exists checklist jsonb not null default '[]'::jsonb;
alter table public.tasks add column if not exists status_before_checklist text;
