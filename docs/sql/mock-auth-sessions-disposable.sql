-- CI fixture ONLY. Never run this in a Supabase project.
-- Deliberately fails if an auth schema already exists.
create schema auth;
create table auth.sessions (
 id uuid primary key,
 user_id uuid not null,
 not_after timestamptz
);
revoke all on schema auth from public,anon,authenticated,service_role;
revoke all on auth.sessions from public,anon,authenticated,service_role;
