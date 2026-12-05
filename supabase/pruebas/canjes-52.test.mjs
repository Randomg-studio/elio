// ELIO · prueba del SQL 52 (canjes v2) con PGlite. Datos simulados, nada real.
// Uso: node canjes-52.test.mjs "<carpeta dist de @electric-sql/pglite>"
// Arma el mismo esquema mínimo que canjes-50.test.mjs, carga el 50 y después el 52 (dos veces) y prueba la prueba Pro/Ultra y elio_puede_invitar.
import { readFileSync } from "node:fs"; import path from "node:path";
const dist = process.argv[2];
if (!dist) { console.log("Falta la carpeta dist de @electric-sql/pglite"); process.exit(2); }
const { PGlite } = await import(path.join(dist, "index.js"));
const { pgcrypto } = await import(path.join(dist, "contrib/pgcrypto.js"));
const db = new PGlite({ extensions: { pgcrypto } });
let ok = 0, mal = 0;
const t = (n, c) => { if (c) ok++; else { mal++; console.log("FALLA:", n); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const falla = async (s, p) => { try { await db.query(s, p); return ""; } catch (e) { return e.message || "x"; } };
const leer = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

await db.exec(`create role anon; create role authenticated; create role service_role;
create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now());
create table public.perfiles (id uuid primary key references auth.users on delete cascade, plan text not null default 'libre' check (plan in ('libre','impulso','pro','ultra')),
  plan_vence date, pausado boolean not null default false, pausado_motivo text, encuesta_hecha boolean default false);
create function public.elio_hoy() returns date language sql stable as $$ select (now() at time zone 'America/Lima')::date $$;
create function public.elio_inicio_semana() returns timestamptz language sql stable as $$ select (date_trunc('week', now() at time zone 'America/Lima')) at time zone 'America/Lima' $$;
create function public.elio_limites(p text) returns json language sql stable as $$ select case p
  when 'ultra' then '{"ventana":150,"semana":780,"motores":["chispa","pulso","orbita","cumbre"]}'::json
  when 'pro' then '{"ventana":100,"semana":540,"motores":["chispa","pulso","orbita","cumbre"]}'::json
  when 'impulso' then '{"ventana":60,"semana":340,"motores":["chispa","pulso","orbita"]}'::json
  else '{"ventana":20,"semana":100,"motores":["chispa"]}'::json end $$;
create table public.pagos (id bigserial primary key, usuario uuid not null references auth.users on delete cascade,
  plan text not null check (plan in ('impulso','pro','ultra')), meses int not null default 1, monto numeric(10,2) not null,
  operacion text not null check (length(operacion) between 4 and 30), estado text not null default 'pendiente' check (estado in ('pendiente','aprobado','rechazado')),
  nota text, creado timestamptz not null default now(), revisado timestamptz, medio text);
create function public.elio_es_pagado(u uuid) returns boolean language sql stable as $$ select exists (select 1 from public.pagos where usuario = u and estado = 'aprobado' and monto > 0) $$;
create table public.consumo (id bigserial primary key, usuario uuid references auth.users on delete cascade, motor text not null default 'orbita',
  funcion text not null check (funcion in ('chat','invitado','biblioteca','busqueda','imagen','probadita','inventario','tribunal','tesis','agente')),
  creditos int not null default 0, costo_usd numeric(12,6) not null default 0, creado timestamptz not null default now());
create table public.creditos_cortesia (id bigserial primary key, usuario uuid not null references auth.users on delete cascade, cantidad int not null, semana timestamptz not null default public.elio_inicio_semana());
create table public.ultra_compartido (titular uuid primary key references auth.users on delete cascade, invitado uuid unique references auth.users on delete set null,
  estado text not null default 'pendiente' check (estado in ('pendiente','activa')));
create function public.elio_plan_logrin(u uuid) returns text language sql stable as $$ select null::text $$;
create function public.elio_max_dispositivos(u uuid) returns int language sql stable as $$ select 2 $$;
create function public.elio_pruebas_libre(u uuid, l text) returns boolean language sql stable as $$ select false $$;
create table public.pruebas_gratis (usuario uuid primary key);
create table public.tareas_agente (id bigserial primary key, usuario uuid not null references auth.users on delete cascade, tipo text not null, estado text not null default 'listo',
  entrada jsonb not null default '{}'::jsonb, creado timestamptz not null default now());
create table public.admin_registro (id bigserial primary key, actor text not null default 'consola', quien text, accion text not null,
  usuario uuid references auth.users on delete set null, detalle jsonb not null default '{}'::jsonb, id_peticion text unique, creado timestamptz not null default now(),
  constraint admin_registro_accion_check check (accion in ('activar_plan')));`);

await db.exec(leer("../50-canjes.sql"));
const sql = leer("../52-canjes-v2.sql");
const r1 = await db.exec(sql);
const r2 = await db.exec(sql);
t("el SQL 52 se corre dos veces sin error", r1.length > 0 && r2.length > 0);
const comp = r2.at(-1).rows;
t("comprobaciones finales: 4 filas, todas en true", comp.length === 4 && comp.every((x) => x.ok === true));
if (!comp.every((x) => x.ok === true)) console.log(comp);

const usuario = async (plan = "libre", vence = null) => {
  const u = (await q(`insert into auth.users (email) values ($1) returning id`, [Math.random() + "@x.test"]))[0].id;
  await q(`insert into public.perfiles (id, plan, plan_vence) values ($1, $2, $3)`, [u, plan, vence]);
  return u;
};
const cred = async (u) => (await q(`select public.elio_creditos($1) r`, [u]))[0].r;
const plan = async (u) => (await q(`select public.elio_plan($1) r`, [u]))[0].r;
const gasto = (u, n, f = "chat") => q(`insert into public.consumo (usuario, funcion, creditos) values ($1, $2, $3) returning id`, [u, f, n]);
const dar = (u, pl, fr = "7/30", dias = 7) => q(`select public.elio_prueba_dar($1, 'ELIO-TEST', now() + ($2 || ' days')::interval, $3, $4) r`, [u, String(dias), fr, pl]);
const fecha = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const invitar = async (u) => (await q(`select public.elio_puede_invitar($1) r`, [u]))[0].r;
const pago = (u, dias, estado = "aprobado", monto = 99.99, plan = "pro") => q(`insert into public.pagos (usuario, plan, monto, operacion, estado, creado, revisado) values ($1, $2, $3, $4, $5, now() - ($6 || ' days')::interval, now() - ($6 || ' days')::interval)`,
  [u, plan, monto, "OP" + Math.floor(Math.random() * 1e9), estado, String(dias)]);

// ---- Prueba Pro de 7 días
const A = await usuario();
const fa = (await dar(A, "pro"))[0].r;
t("prueba Pro 7/30: cupo 540 créditos y 4 diseños (20 × 7/30)", fa.plan === "pro" && fa.cupo_creditos === 540 && fa.cupo_disenos === 4);
const ca = await cred(A);
t("durante la prueba es pro: ventana 100, semana 540", await plan(A) === "pro" && ca.ventana_max === 100 && ca.semana_max === 540 && ca.plan === "pro");
t("la prueba Pro no cuenta como pagada ni como titular Ultra", (await q(`select public.elio_es_pagado($1) a`, [A]))[0].a === false && ca.titular_ultra === false);
const ia = (await q(`select public.elio_cupo_imagen($1) r`, [A]))[0].r;
t("bolsa de Diseños Pro de Pro y topes de Pro", ia.plan === "pro" && ia.bolsa.tope === 4 && ia.dia.tope === 20 && ia.semana.tope === 38);
await gasto(A, 540);
t("al gastar el cupo de 540 no queda más", (await cred(A)).semana_usado === 540 && (await cred(A)).semana_max === 540);
const ea = (await q(`select public.elio_canje_estado($1) r`, [A]))[0].r;
t("estado: prueba con plan pro y puede_invitar false", ea.prueba.plan === "pro" && ea.prueba.activa === true && ea.puede_invitar === false);
await q(`update public.elio_prueba_canje set hasta = now() - interval '1 minute' where usuario = $1`, [A]);
t("al vencer la prueba Pro vuelve a libre", await plan(A) === "libre");

// ---- Prueba Ultra (compatibilidad)
const B = await usuario();
const fb = (await dar(B, "ultra"))[0].r;
t("prueba Ultra 7/30: 780 créditos y 9 diseños", fb.plan === "ultra" && fb.cupo_creditos === 780 && fb.cupo_disenos === 9);
t("prueba Ultra: plan ultra y ventana 150", await plan(B) === "ultra" && (await cred(B)).ventana_max === 150);
const B2 = await usuario();
const fb2 = (await q(`select public.elio_prueba_dar($1, 'X', now() + interval '7 days', '7/30') r`, [B2]))[0].r;
t("sin indicar plan (compatibilidad) se da Ultra", fb2.plan === "ultra");
t("plan inválido se rechaza", (await falla(`select public.elio_prueba_dar($1,'x',now()+interval '1 day','7/30','impulso')`, [await usuario()])).includes("PLAN"));

// ---- Pro pagado: la prueba no se aplica; pausado = libre
const P = await usuario("pro", fecha(20)); await dar(P, "pro");
t("quien ya paga Pro no cambia por la prueba", await plan(P) === "pro");

// ---- Pendiente guarda el plan
const C = await usuario();
await q(`select public.elio_prueba_guardar_pendiente($1,'ELIO-PEND', now() + interval '3 days', '7/30', 'pro')`, [C]);
const hasta = (await q(`select public.elio_prueba_aplicar_pendiente($1) r`, [C]))[0].r;
t("el pendiente se aplica con plan pro", hasta !== null && await plan(C) === "pro");

// ---- elio_puede_invitar
const U1 = await usuario("pro", fecha(10)); await pago(U1, 29);
t("puede_invitar: Pro pagado hace 29 días = false", await invitar(U1) === false);
const U2 = await usuario("pro", fecha(10)); await pago(U2, 31);
t("puede_invitar: Pro pagado hace 31 días = true", await invitar(U2) === true);
const U3 = await usuario("ultra", fecha(10)); await pago(U3, 40, "aprobado", 159.99, "ultra");
t("puede_invitar: Ultra con pago aprobado de 40 días = true", await invitar(U3) === true);
const U4 = await usuario("pro", fecha(10)); await pago(U4, 40, "pendiente");
t("puede_invitar: pago pendiente no cuenta = false", await invitar(U4) === false);
const U5 = await usuario("pro", fecha(10)); await pago(U5, 60, "rechazado");
t("puede_invitar: pago rechazado no cuenta = false", await invitar(U5) === false);
const U6 = await usuario("pro", fecha(10)); await pago(U6, 31); await q(`update public.perfiles set pausado = true where id = $1`, [U6]);
t("puede_invitar: pausado = false", await invitar(U6) === false);
const U7 = await usuario(); await dar(U7, "pro");
t("puede_invitar: solo con prueba (sin pago) = false", await invitar(U7) === false);
const U8 = await usuario("impulso", fecha(10)); await pago(U8, 40, "aprobado", 56.99, "impulso");
t("puede_invitar: Impulso = false", await invitar(U8) === false);
const U9 = await usuario("pro", fecha(-5)); await pago(U9, 60);
t("puede_invitar: plan vencido y fuera de la gracia = false", await invitar(U9) === false);
const U10 = await usuario("pro", fecha(10)); await pago(U10, 5); await pago(U10, 45);
t("puede_invitar: se mira el PRIMER pago aprobado (el más antiguo)", await invitar(U10) === true);
const ua = (await q(`select public.elio_canje_estado($1) r`, [U2]))[0].r;
t("estado de quien puede invitar: puede_invitar true", ua.puede_invitar === true);

// ---- Permisos y WhatsApp pausado
t("anon y authenticated no ejecutan lo nuevo", (await q(`select has_function_privilege('authenticated','public.elio_puede_invitar(uuid)','execute') a, has_function_privilege('anon','public.elio_prueba_dar(uuid,text,timestamptz,text,text)','execute') b,
  has_function_privilege('authenticated','public.elio_prueba_guardar_pendiente(uuid,text,timestamptz,text,text)','execute') c`))[0].a === false);
const com = await q(`select obj_description('public.elio_celular'::regclass) a, obj_description('public.elio_verif_crear(uuid)'::regprocedure, 'pg_proc') b`);
t("tablas y funciones de WhatsApp marcadas «pausado v2» y siguen existiendo", String(com[0].a).includes("pausado v2") && String(com[0].b).includes("pausado v2"));
console.log(`\n${ok} bien, ${mal} mal`);
process.exit(mal ? 1 : 0);
