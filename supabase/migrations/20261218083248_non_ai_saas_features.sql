-- =====================================================================
-- Unibox: Full Non-AI SaaS Features Schema + Strict RLS + Storage
-- =====================================================================

-- 1. Extend channel_accounts to support LINE Official Account
alter table public.channel_accounts
  drop constraint if exists channel_accounts_channel_type_check;
alter table public.channel_accounts
  add constraint channel_accounts_channel_type_check
  check (channel_type in ('email', 'telegram', 'whatsapp', 'messenger', 'instagram', 'line', 'webchat'));

-- 2. Extend contacts with custom_fields
alter table public.contacts
  add column if not exists custom_fields jsonb not null default '{}'::jsonb;

-- 3. Extend conversations with assignment, snooze, priority, SLA & auto-reply tracking
alter table public.conversations
  add column if not exists assignee_id uuid references public.profiles(id) on delete set null,
  add column if not exists snoozed_until timestamptz,
  add column if not exists priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  add column if not exists first_inbound_at timestamptz,
  add column if not exists first_response_at timestamptz,
  add column if not exists sla_breached_at timestamptz,
  add column if not exists last_auto_reply_at timestamptz,
  add column if not exists closed_at timestamptz;

create index if not exists conversations_ws_status_idx
  on public.conversations (workspace_id, status, last_message_at desc);
create index if not exists conversations_assignee_idx
  on public.conversations (workspace_id, assignee_id);
create index if not exists conversations_snoozed_due_idx
  on public.conversations (snoozed_until)
  where status = 'snoozed' and snoozed_until is not null;

-- 4. Extend messages with internal notes, @mentions, CC/BCC, and sender_user_id
alter table public.messages
  add column if not exists is_internal boolean not null default false,
  add column if not exists mentioned_user_ids uuid[] not null default '{}'::uuid[],
  add column if not exists cc_addresses text[] not null default '{}'::text[],
  add column if not exists bcc_addresses text[] not null default '{}'::text[],
  add column if not exists sender_user_id uuid references public.profiles(id) on delete set null;

create index if not exists messages_sender_user_idx
  on public.messages (sender_user_id)
  where sender_user_id is not null;

-- 5. Allow teammates in the same workspace to view each other's profiles
create or replace function private.shares_workspace_with(target_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.workspace_members my_wm
    join public.workspace_members their_wm on their_wm.workspace_id = my_wm.workspace_id
    where my_wm.user_id = (select auth.uid())
      and their_wm.user_id = target_user_id
  );
$$;

revoke execute on function private.shares_workspace_with(uuid) from public, anon;
grant execute on function private.shares_workspace_with(uuid) to authenticated, service_role;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_member on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id or (select private.shares_workspace_with(id)));

-- 6. Workspace settings (business hours, welcome/away auto-replies, SLA, email signature)
create table if not exists public.workspace_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  timezone text not null default 'Asia/Singapore',
  business_hours jsonb not null default '{
    "enabled": false,
    "schedule": {
      "mon": {"enabled": true, "start": "09:00", "end": "18:00"},
      "tue": {"enabled": true, "start": "09:00", "end": "18:00"},
      "wed": {"enabled": true, "start": "09:00", "end": "18:00"},
      "thu": {"enabled": true, "start": "09:00", "end": "18:00"},
      "fri": {"enabled": true, "start": "09:00", "end": "18:00"},
      "sat": {"enabled": false, "start": "09:00", "end": "13:00"},
      "sun": {"enabled": false, "start": "09:00", "end": "13:00"}
    }
  }'::jsonb,
  welcome_enabled boolean not null default false,
  welcome_message text not null default '您好，已收到您的消息，我们的团队会尽快回复您。',
  away_enabled boolean not null default false,
  away_message text not null default '您好，当前为非工作时间，我们已记录您的消息，将在工作时间第一时间回复。',
  auto_reply_cooldown_minutes integer not null default 60 check (auto_reply_cooldown_minutes >= 0 and auto_reply_cooldown_minutes <= 10080),
  sla_first_response_minutes integer not null default 15 check (sla_first_response_minutes >= 1 and sla_first_response_minutes <= 10080),
  email_signature text not null default '',
  round_robin_cursor integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.workspace_settings (workspace_id)
select id from public.workspaces
on conflict (workspace_id) do nothing;

create or replace function private.handle_new_workspace()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new.id, new.created_by, 'owner')
  on conflict (workspace_id, user_id) do nothing;

  insert into public.workspace_settings (workspace_id)
  values (new.id)
  on conflict (workspace_id) do nothing;

  return new;
end;
$$;

-- 7. Workspace invites
create table if not exists public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  role text not null default 'agent' check (role in ('admin', 'agent', 'member')),
  token text not null unique,
  invited_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists workspace_invites_ws_idx on public.workspace_invites (workspace_id, created_at desc);
create index if not exists workspace_invites_invited_by_idx on public.workspace_invites (invited_by);
create index if not exists workspace_invites_accepted_by_idx on public.workspace_invites (accepted_by);

create or replace function public.accept_workspace_invite(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_inv public.workspace_invites%rowtype;
begin
  v_uid := (select auth.uid());
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_inv
  from public.workspace_invites
  where token = p_token
  for update;

  if not found then
    raise exception '邀请链接无效或已失效';
  end if;

  if v_inv.accepted_at is not null then
    raise exception '该邀请已被使用';
  end if;

  if v_inv.expires_at < now() then
    raise exception '该邀请链接已过期';
  end if;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_inv.workspace_id, v_uid, v_inv.role)
  on conflict (workspace_id, user_id) do update set role = excluded.role;

  update public.workspace_invites
  set accepted_at = now(), accepted_by = v_uid
  where id = v_inv.id;

  return v_inv.workspace_id;
end;
$$;

revoke execute on function public.accept_workspace_invite(text) from public, anon;
grant execute on function public.accept_workspace_invite(text) to authenticated, service_role;

-- 8. Quick replies (/ snippets)
create table if not exists public.quick_replies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  shortcut text not null,
  title text not null,
  body text not null,
  category text not null default '通用',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, shortcut)
);

create index if not exists quick_replies_ws_idx on public.quick_replies (workspace_id, category, shortcut);
create index if not exists quick_replies_created_by_idx on public.quick_replies (created_by);

-- 9. Tags (for contacts & conversations)
create table if not exists public.tags (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  color text not null default '#111111',
  created_at timestamptz not null default now(),
  unique (workspace_id, name)
);

create table if not exists public.contact_tags (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (contact_id, tag_id)
);

create index if not exists contact_tags_ws_idx on public.contact_tags (workspace_id);
create index if not exists contact_tags_tag_idx on public.contact_tags (tag_id);

create table if not exists public.conversation_tags (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (conversation_id, tag_id)
);

create index if not exists conversation_tags_ws_idx on public.conversation_tags (workspace_id);
create index if not exists conversation_tags_tag_idx on public.conversation_tags (tag_id);

-- 10. Tasks / Follow-ups
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  assignee_id uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  title text not null,
  description text not null default '',
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'open' check (status in ('open', 'done')),
  due_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tasks_ws_status_due_idx on public.tasks (workspace_id, status, due_at asc nulls last);
create index if not exists tasks_conversation_idx on public.tasks (conversation_id);
create index if not exists tasks_contact_idx on public.tasks (contact_id);
create index if not exists tasks_assignee_idx on public.tasks (assignee_id);
create index if not exists tasks_created_by_idx on public.tasks (created_by);

-- 11. Deterministic routing rules
create table if not exists public.routing_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  enabled boolean not null default true,
  priority integer not null default 100,
  match_mode text not null default 'all' check (match_mode in ('all', 'any')),
  conditions jsonb not null default '[]'::jsonb,
  actions jsonb not null default '[]'::jsonb,
  hit_count integer not null default 0,
  last_hit_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists routing_rules_ws_enabled_prio_idx on public.routing_rules (workspace_id, enabled, priority asc);

-- 12. Outbound notification webhooks
create table if not exists public.notification_webhooks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  provider text not null default 'generic' check (provider in ('generic', 'slack', 'feishu', 'dingtalk', 'telegram')),
  url_enc text not null,
  url_preview text not null default '',
  events text[] not null default array['new_message', 'sla_breach']::text[],
  enabled boolean not null default true,
  last_triggered_at timestamptz,
  last_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists notification_webhooks_ws_idx on public.notification_webhooks (workspace_id, enabled);

-- 13. Enable RLS & create policies on all new tables
alter table public.workspace_settings enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.quick_replies enable row level security;
alter table public.tags enable row level security;
alter table public.contact_tags enable row level security;
alter table public.conversation_tags enable row level security;
alter table public.tasks enable row level security;
alter table public.routing_rules enable row level security;
alter table public.notification_webhooks enable row level security;

create policy workspace_settings_select on public.workspace_settings for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy workspace_settings_insert on public.workspace_settings for insert to authenticated with check ((select private.is_workspace_admin(workspace_id)));
create policy workspace_settings_update on public.workspace_settings for update to authenticated using ((select private.is_workspace_admin(workspace_id))) with check ((select private.is_workspace_admin(workspace_id)));

create policy workspace_invites_select on public.workspace_invites for select to authenticated using ((select private.is_workspace_admin(workspace_id)));
create policy workspace_invites_insert on public.workspace_invites for insert to authenticated with check ((select private.is_workspace_admin(workspace_id)));
create policy workspace_invites_update on public.workspace_invites for update to authenticated using ((select private.is_workspace_admin(workspace_id))) with check ((select private.is_workspace_admin(workspace_id)));
create policy workspace_invites_delete on public.workspace_invites for delete to authenticated using ((select private.is_workspace_admin(workspace_id)));

create policy quick_replies_select on public.quick_replies for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy quick_replies_insert on public.quick_replies for insert to authenticated with check ((select private.is_workspace_member(workspace_id)));
create policy quick_replies_update on public.quick_replies for update to authenticated using ((select private.is_workspace_member(workspace_id))) with check ((select private.is_workspace_member(workspace_id)));
create policy quick_replies_delete on public.quick_replies for delete to authenticated using ((select private.is_workspace_member(workspace_id)));

create policy tags_select on public.tags for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy tags_insert on public.tags for insert to authenticated with check ((select private.is_workspace_member(workspace_id)));
create policy tags_update on public.tags for update to authenticated using ((select private.is_workspace_member(workspace_id))) with check ((select private.is_workspace_member(workspace_id)));
create policy tags_delete on public.tags for delete to authenticated using ((select private.is_workspace_admin(workspace_id)));

create policy contact_tags_select on public.contact_tags for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy contact_tags_insert on public.contact_tags for insert to authenticated with check ((select private.is_workspace_member(workspace_id)));
create policy contact_tags_delete on public.contact_tags for delete to authenticated using ((select private.is_workspace_member(workspace_id)));

create policy conversation_tags_select on public.conversation_tags for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy conversation_tags_insert on public.conversation_tags for insert to authenticated with check ((select private.is_workspace_member(workspace_id)));
create policy conversation_tags_delete on public.conversation_tags for delete to authenticated using ((select private.is_workspace_member(workspace_id)));

create policy tasks_select on public.tasks for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy tasks_insert on public.tasks for insert to authenticated with check ((select private.is_workspace_member(workspace_id)));
create policy tasks_update on public.tasks for update to authenticated using ((select private.is_workspace_member(workspace_id))) with check ((select private.is_workspace_member(workspace_id)));
create policy tasks_delete on public.tasks for delete to authenticated using ((select private.is_workspace_member(workspace_id)));

create policy routing_rules_select on public.routing_rules for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy routing_rules_insert on public.routing_rules for insert to authenticated with check ((select private.is_workspace_admin(workspace_id)));
create policy routing_rules_update on public.routing_rules for update to authenticated using ((select private.is_workspace_admin(workspace_id))) with check ((select private.is_workspace_admin(workspace_id)));
create policy routing_rules_delete on public.routing_rules for delete to authenticated using ((select private.is_workspace_admin(workspace_id)));

create policy notification_webhooks_select on public.notification_webhooks for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy notification_webhooks_insert on public.notification_webhooks for insert to authenticated with check ((select private.is_workspace_admin(workspace_id)));
create policy notification_webhooks_update on public.notification_webhooks for update to authenticated using ((select private.is_workspace_admin(workspace_id))) with check ((select private.is_workspace_admin(workspace_id)));
create policy notification_webhooks_delete on public.notification_webhooks for delete to authenticated using ((select private.is_workspace_admin(workspace_id)));

-- 14. Supabase Storage bucket for attachments & media (private, 20MB max)
insert into storage.buckets (id, name, public, file_size_limit)
values ('unibox-attachments', 'unibox-attachments', false, 20971520)
on conflict (id) do update set public = false, file_size_limit = 20971520;

drop policy if exists unibox_attachments_select on storage.objects;
create policy unibox_attachments_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'unibox-attachments'
    and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (select private.is_workspace_member(((storage.foldername(name))[1])::uuid))
  );

drop policy if exists unibox_attachments_insert on storage.objects;
create policy unibox_attachments_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'unibox-attachments'
    and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (select private.is_workspace_member(((storage.foldername(name))[1])::uuid))
  );

drop policy if exists unibox_attachments_delete on storage.objects;
create policy unibox_attachments_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'unibox-attachments'
    and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (select private.is_workspace_admin(((storage.foldername(name))[1])::uuid))
  );
