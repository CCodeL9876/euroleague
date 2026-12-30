-- Anmelde-Token pro Gerät (Funktionen «euroleague» und «fussball»).
-- Einmal im Supabase-Dashboard unter «SQL Editor» einfügen und ausführen. Mehrfach ausführen schadet nicht.

-- Eine Zeile pro angemeldetem Gerät. Gespeichert wird nur die Prüfsumme des Tokens, nie das Token selbst.
create table if not exists public.el_sessions (
  token_hash text primary key,
  profile_key text not null references public.el_profiles(key) on delete cascade,
  device text not null default '',
  created_at timestamptz not null default now(),
  last_used timestamptz not null default now()
);
create index if not exists el_sessions_profile on public.el_sessions (profile_key);
alter table public.el_sessions enable row level security;   -- keine Policies: nur die Funktionen (service_role) kommen daran
revoke all on table public.el_sessions from anon, authenticated;

-- Mitteilungen hängen am Gerät: wird es abgemeldet, enden auch seine Mitteilungen
alter table public.el_fb_push add column if not exists session text references public.el_sessions(token_hash) on delete cascade;

-- PIN vergessen: neue PIN für ein Profil setzen und alle seine Geräte abmelden. Teams und Einstellungen bleiben erhalten.
-- Aufruf im SQL Editor:  select public.el_pin_reset('Name', '482915');
create or replace function public.el_pin_reset(profil text, neue_pin text)
returns text
language plpgsql
set search_path = public
as $$
declare
  k text := lower(trim(profil));
begin
  if neue_pin !~ '^\d{6,8}$' then return 'Die PIN muss 6 bis 8 Ziffern haben.'; end if;
  -- Einfache Prüfsumme; bei der nächsten Anmeldung ersetzt die Funktion sie durch das langsame Verfahren
  update el_profiles set pin_hash = encode(sha256(convert_to(neue_pin || ':' || k, 'UTF8')), 'hex'), updated_at = now() where key = k;
  if not found then return 'Kein Profil mit diesem Namen.'; end if;
  delete from el_sessions where profile_key = k;
  delete from el_fb_push where profile_key = k;
  return 'Neue PIN gesetzt, alle Geräte abgemeldet.';
end;
$$;
revoke all on function public.el_pin_reset(text, text) from public, anon, authenticated;
