-- Move invite acceptance helper out of exposed public schema and index assignee_id FK directly
drop function if exists public.accept_workspace_invite(text);

create index if not exists conversations_assignee_fk_idx
  on public.conversations (assignee_id)
  where assignee_id is not null;
