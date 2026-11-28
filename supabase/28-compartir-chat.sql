-- ELIO · Versión 28 (28-nov-2026): compartir un chat con un enlace (solo lectura).
--  - Se comparte una COPIA del chat en ese momento (no se actualiza sola; «Compartir» otra vez la renueva con el mismo enlace).
--  - Los chats de proyectos cerrados no se pueden compartir. Máximo 50 enlaces activos por persona y 20 por hora.
--  - La copia pasa por el escudo (las claves, tarjetas y documentos ya se guardan tapados; aquí se vuelve a tapar lo básico).
--  - El enlace es aleatorio (no se puede adivinar), la página pide a los buscadores no indexarla y se puede quitar cuando quieras.
--  - Al borrar el chat o la cuenta, el enlace deja de funcionar.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

create table if not exists public.chats_compartidos (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{16,32}$'),
  usuario uuid not null references auth.users on delete cascade,
  conversacion uuid not null unique references public.conversaciones on delete cascade,
  titulo text not null check (length(titulo) <= 120),
  mensajes jsonb not null default '[]'::jsonb,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now(),
  vistas int not null default 0
);
create index if not exists compartidos_usuario on public.chats_compartidos (usuario, creado desc);
alter table public.chats_compartidos enable row level security;
drop policy if exists "compartidos propios" on public.chats_compartidos;
create policy "compartidos propios" on public.chats_compartidos for select using (usuario = auth.uid());

-- Tapado básico extra (por si el chat es anterior al escudo): claves conocidas, tarjetas de 16 dígitos y DNI con su palabra
create or replace function public.elio_tapar_basico(t text) returns text
language sql immutable as $$
  select regexp_replace(regexp_replace(regexp_replace(coalesce(t, ''),
    '(sk-[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})', '[SECRETO_ELIMINADO]', 'g'),
    '\m(\d{4}[ -]?){3}\d{4}\M', '[SECRETO_ELIMINADO]', 'g'),
    '((dni|d\.n\.i\.?)\s*(n[°º.]?|nro\.?|es)?\s*:?\s*)\d{8}', '\1[DOCUMENTO]', 'gi')
$$;

-- Crea o renueva el enlace de un chat propio. Devuelve el id del enlace.
create or replace function public.elio_compartir_chat(c uuid) returns text
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); cv record; nid text; msgs jsonb;
begin
  if u is null then raise exception 'Inicia sesión.'; end if;
  select id, titulo, proyecto into cv from public.conversaciones where id = c and usuario = u;
  if not found then raise exception 'No encontré ese chat.'; end if;
  if cv.proyecto is not null and not public.elio_conv_abierta(c) then raise exception 'Abre el proyecto con su contraseña para compartir este chat.'; end if;
  perform pg_advisory_xact_lock(hashtext('compartir:' || u::text));
  if not exists (select 1 from public.chats_compartidos where conversacion = c) then
    if (select count(*) from public.chats_compartidos where usuario = u) >= 50 then raise exception 'Llegaste a 50 enlaces compartidos. Quita alguno para compartir otro.'; end if;
    if (select count(*) from public.chats_compartidos where usuario = u and creado > now() - interval '1 hour') >= 20 then raise exception 'Compartiste muchos chats seguidos. Espera un rato.'; end if;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('rol', m.rol, 'texto', left(public.elio_tapar_basico(m.contenido), 20000)) order by m.id), '[]'::jsonb) into msgs
    from (select id, rol, contenido from public.mensajes where conversacion = c order by id desc limit 200) m;
  if jsonb_array_length(msgs) = 0 then raise exception 'Ese chat todavía no tiene mensajes.'; end if;
  nid := (select id from public.chats_compartidos where conversacion = c);
  if nid is null then
    nid := replace(replace(encode(extensions.gen_random_bytes(15), 'base64'), '+', '-'), '/', '_');
    insert into public.chats_compartidos (id, usuario, conversacion, titulo, mensajes) values (nid, u, c, left(cv.titulo, 120), msgs);
  else
    update public.chats_compartidos set titulo = left(cv.titulo, 120), mensajes = msgs, actualizado = now() where id = nid;
  end if;
  return nid;
end $$;
revoke all on function public.elio_compartir_chat(uuid) from public, anon;
grant execute on function public.elio_compartir_chat(uuid) to authenticated;

create or replace function public.elio_dejar_de_compartir(c uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.chats_compartidos where conversacion = c and usuario = auth.uid()
$$;
revoke all on function public.elio_dejar_de_compartir(uuid) from public, anon;
grant execute on function public.elio_dejar_de_compartir(uuid) to authenticated;

-- Lectura pública por enlace (sin nombre, sin correo, sin id de la persona)
create or replace function public.elio_chat_compartido(enlace text) returns json
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if coalesce(enlace, '') !~ '^[A-Za-z0-9_-]{16,32}$' then return null; end if;
  update public.chats_compartidos set vistas = vistas + 1 where id = enlace returning titulo, mensajes, actualizado into r;
  if not found then return null; end if;
  return json_build_object('titulo', r.titulo, 'mensajes', r.mensajes, 'fecha', to_char(r.actualizado at time zone 'America/Lima', 'YYYY-MM-DD'));
end $$;
revoke all on function public.elio_chat_compartido(text) from public;
grant execute on function public.elio_chat_compartido(text) to anon, authenticated;

-- Comprobación: 4 filas en «true»
select 'compartidos_rls' as que, (select rowsecurity from pg_tables where schemaname='public' and tablename='chats_compartidos') as ok
union all select 'compartir_no_anon', not has_function_privilege('anon', 'public.elio_compartir_chat(uuid)', 'execute')
union all select 'leer_anon', has_function_privilege('anon', 'public.elio_chat_compartido(text)', 'execute')
union all select 'tapado_ok', public.elio_tapar_basico('mi DNI es 45678912 y sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV') = 'mi DNI es [DOCUMENTO] y [SECRETO_ELIMINADO]';
