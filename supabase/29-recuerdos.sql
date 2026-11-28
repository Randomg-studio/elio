-- ELIO · Versión 29 (28-nov-2026): memoria automática («Lo que Elio recuerda de ti»).
--  - Elio anota datos ÚTILES y DURADEROS que la persona cuenta («tengo una bodega en Tarapoto», «prefiero respuestas cortas»).
--  - También a pedido: «recuerda que…» guarda y «olvida que…» borra.
--  - Nunca guarda datos sensibles (salud, religión, política, vida sexual, origen, dinero personal, documentos, claves,
--    datos de menores o de otras personas). Nunca en crisis ni en chats de proyectos con contraseña.
--  - Cada vez que recuerda algo, se lo muestra a la persona con «Olvidar». Se ve, se corrige y se borra en «Privacidad y mis datos».
--  - Se puede apagar: al apagarla se borra todo lo recordado.
--  - Tope fijo por plan: Libre 15 · Impulso 60 · Ultra 150 recuerdos.
-- Se ejecuta en el SQL Editor del proyecto «elio». Se puede repetir sin daño.

alter table public.perfiles add column if not exists memoria_auto boolean not null default true;

create table if not exists public.recuerdos (
  id bigserial primary key,
  usuario uuid not null references auth.users on delete cascade,
  texto text not null check (length(texto) between 3 and 200),
  origen text not null default 'auto' check (origen in ('auto', 'pedido', 'tu')),   -- auto = Elio lo notó · pedido = «recuerda que…» · tu = lo escribió en el panel
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
create index if not exists recuerdos_usuario on public.recuerdos (usuario, actualizado desc);
alter table public.recuerdos enable row level security;
drop policy if exists "recuerdos propios ver" on public.recuerdos;
create policy "recuerdos propios ver" on public.recuerdos for select using (usuario = auth.uid());
drop policy if exists "recuerdos propios borrar" on public.recuerdos;
create policy "recuerdos propios borrar" on public.recuerdos for delete using (usuario = auth.uid());
-- Crear y editar: solo con las funciones de abajo (revisan el tope y el largo).

create or replace function public.elio_tope_recuerdos(u uuid) returns int
language sql stable security definer set search_path = public as $$
  select case public.elio_plan(u) when 'ultra' then 150 when 'impulso' then 60 else 15 end
$$;
revoke all on function public.elio_tope_recuerdos(uuid) from public, anon, authenticated;

-- Lo usa el servidor (elio-chat): guarda sin pasar el tope y sin repetir. Devuelve el id o null.
create or replace function public.elio_recordar(u uuid, t text, o text) returns bigint
language plpgsql security definer set search_path = public as $$
declare nid bigint; limpio text := left(regexp_replace(trim(coalesce(t, '')), '\s+', ' ', 'g'), 200);
begin
  if length(limpio) < 3 or o not in ('auto', 'pedido', 'tu') then return null; end if;
  if not coalesce((select memoria_auto from public.perfiles where id = u), true) then return null; end if;
  perform pg_advisory_xact_lock(hashtext('recuerdos:' || u::text));
  if exists (select 1 from public.recuerdos where usuario = u and lower(texto) = lower(limpio)) then return null; end if;
  if (select count(*) from public.recuerdos where usuario = u) >= public.elio_tope_recuerdos(u) then return null; end if;
  insert into public.recuerdos (usuario, texto, origen) values (u, limpio, o) returning id into nid;
  return nid;
end $$;
revoke all on function public.elio_recordar(uuid, text, text) from public, anon, authenticated;

-- Desde la web: agregar uno a mano, corregir o borrar todo, y prender/apagar
create or replace function public.elio_recuerdo_agregar(texto text) returns bigint
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); nid bigint;
begin
  if u is null then raise exception 'Inicia sesión.'; end if;
  if length(trim(coalesce(texto, ''))) < 3 or length(texto) > 200 then raise exception 'Escribe entre 3 y 200 caracteres.'; end if;
  if not coalesce((select memoria_auto from public.perfiles where id = u), true) then raise exception 'La memoria está apagada. Préndela para agregar recuerdos.'; end if;
  if (select count(*) from public.recuerdos where usuario = u) >= public.elio_tope_recuerdos(u) then
    raise exception 'Llegaste a % recuerdos, el máximo de tu plan. Borra alguno para agregar otro.', public.elio_tope_recuerdos(u); end if;
  nid := public.elio_recordar(u, texto, 'tu');
  if nid is null then raise exception 'Ese recuerdo ya está guardado.'; end if;
  return nid;
end $$;
revoke all on function public.elio_recuerdo_agregar(text) from public, anon;
grant execute on function public.elio_recuerdo_agregar(text) to authenticated;

create or replace function public.elio_recuerdo_editar(r bigint, texto text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(trim(coalesce(texto, ''))) < 3 or length(texto) > 200 then raise exception 'Escribe entre 3 y 200 caracteres.'; end if;
  update public.recuerdos set texto = left(regexp_replace(trim(texto), '\s+', ' ', 'g'), 200), origen = 'tu', actualizado = now()
   where id = r and usuario = auth.uid();
  if not found then raise exception 'Ese recuerdo no existe.'; end if;
end $$;
revoke all on function public.elio_recuerdo_editar(bigint, text) from public, anon;
grant execute on function public.elio_recuerdo_editar(bigint, text) to authenticated;

create or replace function public.elio_memoria_ajustar(activar boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión.'; end if;
  update public.perfiles set memoria_auto = activar where id = auth.uid();
  if not activar then delete from public.recuerdos where usuario = auth.uid(); end if;   -- apagar = olvidar todo
end $$;
revoke all on function public.elio_memoria_ajustar(boolean) from public, anon;
grant execute on function public.elio_memoria_ajustar(boolean) to authenticated;

create or replace function public.elio_mis_recuerdos() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'activa', coalesce((select memoria_auto from public.perfiles where id = auth.uid()), true),
    'tope', public.elio_tope_recuerdos(auth.uid()),
    'lista', coalesce((select json_agg(json_build_object('id', id, 'texto', texto, 'origen', origen, 'fecha', actualizado) order by actualizado desc)
                         from public.recuerdos where usuario = auth.uid()), '[]'::json))
  where auth.uid() is not null
$$;
revoke all on function public.elio_mis_recuerdos() from public, anon;
grant execute on function public.elio_mis_recuerdos() to authenticated;

-- Comprobación: 5 filas en «true»
select 'recuerdos_rls' as que, (select rowsecurity from pg_tables where schemaname='public' and tablename='recuerdos') as ok
union all select 'columna_memoria_auto', exists (select 1 from information_schema.columns where table_schema='public' and table_name='perfiles' and column_name='memoria_auto')
union all select 'recordar_no_publico', not has_function_privilege('authenticated', 'public.elio_recordar(uuid,text,text)', 'execute')
union all select 'agregar_si_usuario', has_function_privilege('authenticated', 'public.elio_recuerdo_agregar(text)', 'execute')
union all select 'anon_no_lee', not has_function_privilege('anon', 'public.elio_mis_recuerdos()', 'execute');
