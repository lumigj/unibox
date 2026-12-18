-- =====================================================================
-- WorkAI Nexus: Multi-Tenant Omnichannel Inbox Schema + Strict RLS
-- Deployed to Supabase project: workai-nexus (ap-southeast-1)
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  tagline text not null default '',
  accent_color text not null default '#111111',
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'agent', 'member')),
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

create table public.channel_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  channel_type text not null check (channel_type in ('email', 'telegram', 'whatsapp', 'messenger', 'instagram', 'webchat')),
  provider_preset text not null default 'custom',
  display_name text not null,
  account_address text not null,
  config_public jsonb not null default '{}'::jsonb,
  credentials_enc text not null,
  status text not null default 'connected' check (status in ('connected', 'syncing', 'error', 'paused')),
  last_synced_at timestamptz,
  last_error text,
  sync_cursor jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, channel_type, account_address)
);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  display_name text not null,
  email text,
  phone text,
  company text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.contact_identities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  channel_type text not null,
  external_id text not null,
  handle text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, channel_type, external_id)
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  channel_account_id uuid not null references public.channel_accounts(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  channel_type text not null,
  subject text not null default '',
  external_thread_key text not null,
  status text not null default 'open' check (status in ('open', 'snoozed', 'closed')),
  ai_enabled boolean not null default false,
  unread_count integer not null default 0,
  last_message_preview text not null default '',
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, channel_account_id, external_thread_key)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  channel_account_id uuid not null references public.channel_accounts(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  direction text not null check (direction in ('inbound', 'outbound', 'system')),
  sender_name text not null default '',
  sender_address text not null default '',
  recipient_address text not null default '',
  external_message_id text not null,
  in_reply_to text,
  references_header text,
  subject text not null default '',
  body_text text not null default '',
  body_html text,
  attachments jsonb not null default '[]'::jsonb,
  delivery_status text not null default 'delivered' check (delivery_status in ('queued', 'sent', 'delivered', 'failed')),
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (channel_account_id, external_message_id)
);

create index workspaces_created_by_idx on public.workspaces (created_by);
create index workspace_members_user_ws_idx on public.workspace_members (user_id, workspace_id);
create index workspace_members_ws_idx on public.workspace_members (workspace_id);
create index channel_accounts_ws_type_idx on public.channel_accounts (workspace_id, channel_type);
create index channel_accounts_created_by_idx on public.channel_accounts (created_by);
create index contacts_ws_email_idx on public.contacts (workspace_id, lower(email));
create index contact_identities_contact_idx on public.contact_identities (contact_id);
create index conversations_ws_last_msg_idx on public.conversations (workspace_id, last_message_at desc);
create index conversations_account_idx on public.conversations (channel_account_id);
create index conversations_contact_idx on public.conversations (contact_id);
create index messages_conv_sent_idx on public.messages (conversation_id, sent_at asc);
create index messages_ws_sent_idx on public.messages (workspace_id, sent_at desc);

create or replace function private.is_workspace_member(ws_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = ws_id and wm.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_workspace_admin(ws_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = ws_id and wm.user_id = (select auth.uid())
      and wm.role in ('owner', 'admin')
  );
$$;

revoke execute on function private.is_workspace_member(uuid) from public, anon;
grant execute on function private.is_workspace_member(uuid) to authenticated, service_role;
revoke execute on function private.is_workspace_admin(uuid) from public, anon;
grant execute on function private.is_workspace_admin(uuid) to authenticated, service_role;

create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(new.email, ''), '@', 1))
  )
  on conflict (id) do update set email = excluded.email, updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

create or replace function private.handle_new_workspace()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new.id, new.created_by, 'owner')
  on conflict (workspace_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_workspace_created on public.workspaces;
create trigger on_workspace_created
  after insert on public.workspaces
  for each row execute function private.handle_new_workspace();

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.channel_accounts enable row level security;
alter table public.contacts enable row level security;
alter table public.contact_identities enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

create policy profiles_select_own on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy profiles_update_own on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy workspaces_select_member on public.workspaces for select to authenticated using (created_by = (select auth.uid()) or (select private.is_workspace_member(id)));
create policy workspaces_insert_auth on public.workspaces for insert to authenticated with check (created_by = (select auth.uid()));
create policy workspaces_update_admin on public.workspaces for update to authenticated using ((select private.is_workspace_admin(id))) with check ((select private.is_workspace_admin(id)));
create policy workspaces_delete_owner on public.workspaces for delete to authenticated using (created_by = (select auth.uid()));

create policy workspace_members_select on public.workspace_members for select to authenticated using (user_id = (select auth.uid()) or (select private.is_workspace_member(workspace_id)));
create policy workspace_members_insert_admin on public.workspace_members for insert to authenticated with check ((select private.is_workspace_admin(workspace_id)));
create policy workspace_members_update_admin on public.workspace_members for update to authenticated using ((select private.is_workspace_admin(workspace_id))) with check ((select private.is_workspace_admin(workspace_id)));
create policy workspace_members_delete_admin on public.workspace_members for delete to authenticated using ((select private.is_workspace_admin(workspace_id)));

create policy channel_accounts_select on public.channel_accounts for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy channel_accounts_insert on public.channel_accounts for insert to authenticated with check ((select private.is_workspace_admin(workspace_id)));
create policy channel_accounts_update on public.channel_accounts for update to authenticated using ((select private.is_workspace_admin(workspace_id))) with check ((select private.is_workspace_admin(workspace_id)));
create policy channel_accounts_delete on public.channel_accounts for delete to authenticated using ((select private.is_workspace_admin(workspace_id)));

create policy contacts_select on public.contacts for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy contacts_insert on public.contacts for insert to authenticated with check ((select private.is_workspace_member(workspace_id)));
create policy contacts_update on public.contacts for update to authenticated using ((select private.is_workspace_member(workspace_id))) with check ((select private.is_workspace_member(workspace_id)));
create policy contacts_delete on public.contacts for delete to authenticated using ((select private.is_workspace_admin(workspace_id)));

create policy contact_identities_select on public.contact_identities for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy contact_identities_insert on public.contact_identities for insert to authenticated with check ((select private.is_workspace_member(workspace_id)));
create policy contact_identities_update on public.contact_identities for update to authenticated using ((select private.is_workspace_member(workspace_id))) with check ((select private.is_workspace_member(workspace_id)));
create policy contact_identities_delete on public.contact_identities for delete to authenticated using ((select private.is_workspace_admin(workspace_id)));

create policy conversations_select on public.conversations for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy conversations_insert on public.conversations for insert to authenticated with check ((select private.is_workspace_member(workspace_id)));
create policy conversations_update on public.conversations for update to authenticated using ((select private.is_workspace_member(workspace_id))) with check ((select private.is_workspace_member(workspace_id)));
create policy conversations_delete on public.conversations for delete to authenticated using ((select private.is_workspace_admin(workspace_id)));

create policy messages_select on public.messages for select to authenticated using ((select private.is_workspace_member(workspace_id)));
create policy messages_insert on public.messages for insert to authenticated with check ((select private.is_workspace_member(workspace_id)));
create policy messages_update on public.messages for update to authenticated using ((select private.is_workspace_member(workspace_id))) with check ((select private.is_workspace_member(workspace_id)));
create policy messages_delete on public.messages for delete to authenticated using ((select private.is_workspace_admin(workspace_id)));
