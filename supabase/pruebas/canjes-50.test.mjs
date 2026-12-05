// ELIO · prueba del SQL 50 (códigos de canje) con PGlite. Datos simulados, nada real.
// Uso: node canjes-50.test.mjs "<carpeta dist de @electric-sql/pglite>"
// Arma un esquema mínimo (las tablas y funciones de las que depende el SQL 50), corre el SQL 50 dos veces y prueba las reglas.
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

const sql = leer("../50-canjes.sql");
const r1 = await db.exec(sql);
const r2 = await db.exec(sql);
t("el SQL 50 se corre dos veces sin error", r1.length > 0 && r2.length > 0);
const comp = r2.at(-1).rows;
t("comprobaciones finales: 15 filas, todas en true", comp.length === 15 && comp.every((x) => x.ok === true));
if (!comp.every((x) => x.ok === true)) console.log(comp.filter((x) => x.ok !== true));

const usuario = async (plan = "libre", vence = null) => {
  const u = (await q(`insert into auth.users (email) values ($1) returning id`, [Math.random() + "@x.test"]))[0].id;
  await q(`insert into public.perfiles (id, plan, plan_vence) values ($1, $2, $3)`, [u, plan, vence]);
  return u;
};
const cred = async (u) => (await q(`select public.elio_creditos($1) r`, [u]))[0].r;
const plan = async (u) => (await q(`select public.elio_plan($1) r`, [u]))[0].r;
const gasto = (u, n, f = "chat") => q(`insert into public.consumo (usuario, funcion, creditos) values ($1, $2, $3) returning id`, [u, f, n]);
const dar = (u, fr = "7/30", dias = 7) => q(`select public.elio_prueba_dar($1, 'ELIO-TEST', now() + ($2 || ' days')::interval, $3) r`, [u, String(dias), fr]);
const premio = async (u, ref, cant = 200, dias = 90) => (await q(`select public.elio_premio_dar($1, $2, $3, now() + ($4 || ' days')::interval) r`, [u, ref, cant, String(dias)]))[0].r;

// ---- Prueba Ultra de 7 días con cupo cerrado
const A = await usuario();
t("antes de la prueba: libre", await plan(A) === "libre" && (await cred(A)).semana_max === 100);
const fila = (await dar(A))[0].r;
t("prueba 7/30: cupo 780 créditos y 9 diseños", fila.cupo_creditos === 780 && fila.cupo_disenos === 9 && fila.plan === "ultra");
t("durante la prueba es ultra, ventana 150, semana 780", await plan(A) === "ultra" && (await cred(A)).ventana_max === 150 && (await cred(A)).semana_max === 780);
t("la prueba no cuenta como pagada ni comparte", (await q(`select public.elio_es_pagado($1) a, public.elio_comparte($1) b`, [A]))[0].a === false && (await q(`select public.elio_comparte($1) b`, [A]))[0].b === false);
t("el perfil no se toca", (await q(`select plan from public.perfiles where id=$1`, [A]))[0].plan === "libre");
t("dar la prueba otra vez no cambia nada (una por cuenta)", (await dar(A, "30/30"))[0].r.cupo_creditos === 780);
await q(`update public.elio_prueba_canje set hasta = now() - interval '1 minute' where usuario = $1`, [A]);
t("después de «hasta» vuelve a libre", await plan(A) === "libre" && (await cred(A)).semana_max === 100 && (await cred(A)).titular_ultra === false);

const B = await usuario();
await dar(B, "3/30");
const cb = await cred(B);
t("cupo cerrado 3/30: 334 créditos y 4 diseños", cb.semana_max === 334 && (await q(`select cupo_disenos n from public.elio_prueba_canje where usuario=$1`, [B]))[0].n === 4);
await gasto(B, 100);
t("gastar 100 deja 234: el tope sigue en 334", (await cred(B)).semana_max === 334 && (await cred(B)).semana_usado === 100);
await gasto(B, 234, "imagen");
t("al gastar todo el cupo no queda nada (334 de 334)", (await cred(B)).semana_max === 334 && (await cred(B)).semana_usado === 334);
t("fracción mala se rechaza", (await falla(`select public.elio_prueba_dar($1,'x',now()+interval '1 day','31/30')`, [await usuario()])).includes("FRACCION")
  && (await falla(`select public.elio_prueba_dar($1,'x',now()+interval '1 day','abc')`, [await usuario()])).includes("FRACCION"));

// Quien ya tiene un plan de pago no usa la prueba; si paga durante la prueba, la prueba deja de valer; pausado = libre
const fecha = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const I = await usuario("impulso", fecha(20)); await dar(I);
t("impulso + prueba: sigue impulso (la prueba solo vale para libre)", await plan(I) === "impulso");
const I2 = await usuario(); await dar(I2);
t("libre + prueba = ultra", await plan(I2) === "ultra");
await q(`update public.perfiles set plan='impulso', plan_vence=$2 where id=$1`, [I2, fecha(20)]);
t("si paga Impulso durante la prueba: impulso, cupo normal de impulso y sin bolsa de la prueba", await plan(I2) === "impulso" && (await cred(I2)).semana_max === 340 && (await q(`select public.elio_cupo_imagen($1) r`, [I2]))[0].r.bolsa.tope === 0);
await q(`update public.perfiles set plan='libre', plan_vence=null where id=$1`, [I2]);
t("si vuelve a libre antes de «hasta», la prueba sigue viva", await plan(I2) === "ultra");
await q(`update public.perfiles set pausado=true where id=$1`, [I2]);
t("pausado = libre aun con prueba", await plan(I2) === "libre" && (await cred(I2)).semana_max === 100);
await q(`update public.perfiles set pausado=false where id=$1`, [I2]);
const P = await usuario("pro", fecha(20)); await dar(P);
t("quien ya tiene Pro no cambia de plan por la prueba", await plan(P) === "pro");

// Ultra para 2: el titular en prueba no comparte ni da Ultra al invitado; un Ultra de verdad sí
const T = await usuario(), V = await usuario(); await dar(T);
await q(`insert into public.ultra_compartido (titular, invitado, estado) values ($1, $2, 'activa')`, [T, V]);
t("titular en prueba: no comparte y el invitado queda libre", (await q(`select public.elio_comparte($1) a`, [T]))[0].a === false && await plan(V) === "libre");
const T2 = await usuario("ultra", fecha(20)), V2 = await usuario();
await q(`insert into public.ultra_compartido (titular, invitado, estado) values ($1, $2, 'activa')`, [T2, V2]);
t("Ultra de verdad: sigue compartiendo (mitad de créditos) y el invitado es ultra", await plan(V2) === "ultra" && (await cred(T2)).semana_max === 390);

// Bolsa de Diseños Pro de la prueba
const D = await usuario(); await dar(D);
const cup = (await q(`select public.elio_cupo_imagen($1) r`, [D]))[0].r;
t("bolsa de la prueba = 9 diseños", cup.bolsa.tope === 9 && cup.plan === "ultra");
await q(`insert into public.tareas_agente (usuario, tipo, entrada) values ($1, 'imagen', '{"bolsa":true}')`, [D]);
t("la bolsa cuenta los usados", (await q(`select public.elio_cupo_imagen($1) r`, [D]))[0].r.bolsa.usadas === 1);
const U40 = await usuario("ultra", fecha(20));
t("Ultra de verdad conserva la bolsa de 40", (await q(`select public.elio_cupo_imagen($1) r`, [U40]))[0].r.bolsa.tope === 40);

// ---- Premio +200: suma, se gasta primero el que vence antes, vence
const C = await usuario();
const p1 = await premio(C, "elio-pago-1");
t("premio nuevo", p1.nuevo === true && (await cred(C)).semana_max === 300 && (await cred(C)).premio === 200 && (await cred(C)).ventana_max === 220);
t("mismo pago_ref no premia dos veces", (await premio(C, "elio-pago-1")).nuevo === false && (await cred(C)).premio === 200 && (await q(`select count(*)::int n from public.elio_premios where usuario=$1`, [C]))[0].n === 1);
await gasto(C, 80);
t("dentro del límite del plan no se toca el premio", (await cred(C)).premio === 200 && (await cred(C)).semana_max === 300);
await gasto(C, 50);
let c = await cred(C);
t("pasar del límite gasta el premio (30), quedan 170 y el total restante sigue siendo 170", c.premio === 170 && c.semana_usado === 130 && c.semana_max - c.semana_usado === 170);
await gasto(C, 100);
c = await cred(C);
t("otro gasto de 100: premio 70, restante 70 (sin contar doble)", c.premio === 70 && c.semana_max - c.semana_usado === 70);
t("ventana = 20 del plan + saldo 70 + 130 ya gastados del premio (sin contar doble)", c.ventana_max === 20 + 70 + 130);
await q(`update public.elio_premios set vence = now() - interval '1 second' where usuario=$1`, [C]);
c = await cred(C);
t("al vencer el premio, desaparece lo no usado y lo usado queda gastado", c.premio === 0 && c.premio_vence === null && c.semana_max - c.semana_usado === 0);

// FIFO: el que vence primero se gasta primero
const F = await usuario();
await premio(F, "elio-pago-f60", 100, 60); await premio(F, "elio-pago-f30", 100, 30);
await gasto(F, 100); await gasto(F, 150);
const uso = await q(`select p.pago_ref, sum(x.creditos)::int n from public.elio_premio_uso x join public.elio_premios p on p.id = x.premio group by 1 order by 1`);
t("FIFO: primero el de 30 días (100) y luego 50 del de 60", uso.find((x) => x.pago_ref === "elio-pago-f30")?.n === 100 && uso.find((x) => x.pago_ref === "elio-pago-f60")?.n === 50);
t("nunca se pasa del saldo del premio", (await falla(`select public.elio_premio_dar($1,'z',1001,now()+interval '1 day')`, [F])).includes("CANTIDAD") && (await falla(`select public.elio_premio_dar($1,'z2',10,now()+interval '200 days')`, [F])).includes("VENCE"));
// Reembolso: bajar los créditos de un consumo libera el premio
await q(`update public.consumo set creditos = 0 where usuario=$1 and creditos = 150`, [F]);
t("si se devuelven los créditos de un gasto, el premio se libera", (await cred(F)).premio === 200 && (await q(`select count(*)::int n from public.elio_premio_uso x join public.consumo c on c.id=x.consumo where c.usuario=$1`, [F]))[0].n === 0);

// ---- Prueba + premio: el gasto total nunca pasa de cupo de la prueba + saldo del premio
const K = await usuario(); await dar(K, "3/30"); await premio(K, "elio-pago-k", 200);
let k = await cred(K);
t("prueba 334 + premio 200: se puede gastar 534 en total", k.semana_max === 534 && k.premio === 200);
await gasto(K, 334);
k = await cred(K);
t("al agotar el cupo de la prueba el premio sigue intacto y quedan 200", k.premio === 200 && k.semana_max - k.semana_usado === 200);
await gasto(K, 150);
k = await cred(K);
t("pasar del cupo de la prueba gasta el premio (150), quedan 50", k.premio === 50 && k.semana_max - k.semana_usado === 50);
await gasto(K, 50);
k = await cred(K);
t("se gastan los últimos 50: ya no queda nada (534 de 534)", k.premio === 0 && k.semana_usado === 534 && k.semana_max === 534);
t("sin saldo, no hay más: lo que queda es 0", k.semana_max - k.semana_usado === 0 && (await q(`select coalesce(sum(creditos),0)::int n from public.elio_premio_uso`))[0].n >= 200);
// Premio + prueba cuando el plan de la persona sí alcanza: no se toca el premio mientras haya cupo
const K2 = await usuario(); await dar(K2); await premio(K2, "elio-pago-k2", 200); await gasto(K2, 700);
t("con cupo de prueba de sobra el premio no se toca", (await cred(K2)).premio === 200);

// ---- Canje aprobado sin aplicar: queda pendiente y se aplica sin llamar al puente
const N = await usuario();
await q(`select public.elio_prueba_guardar_pendiente($1,'ELIO-PEND', now() + interval '5 days', '7/30')`, [N]);
t("pendiente: se aplica y da la prueba", (await q(`select public.elio_prueba_aplicar_pendiente($1) r`, [N]))[0].r !== null && await plan(N) === "ultra"
  && (await q(`select count(*)::int n from public.elio_prueba_pendiente where usuario=$1`, [N]))[0].n === 0);
t("sin pendiente devuelve null", (await q(`select public.elio_prueba_aplicar_pendiente($1) r`, [N]))[0].r === null);
const N2 = await usuario();
await q(`select public.elio_prueba_guardar_pendiente($1,'ELIO-VIEJO', now() + interval '1 second', '7/30')`, [N2]);
await q(`update public.elio_prueba_pendiente set hasta = now() - interval '1 minute' where usuario=$1`, [N2]);
t("pendiente vencido se descarta", (await q(`select public.elio_prueba_aplicar_pendiente($1) r`, [N2]))[0].r === null && await plan(N2) === "libre");

// ---- Pago anulado: quita solo lo no usado
const G = await usuario(); await premio(G, "elio-pago-g");
await gasto(G, 100); await gasto(G, 130);
const q1 = (await q(`select public.elio_premio_quitar('elio-pago-g') r`))[0].r;
t("anular quita solo lo no usado (70) y lo usado queda", q1.quitado === true && q1.saldo_quitado === 70 && (await cred(G)).premio === 0 && (await cred(G)).semana_max - (await cred(G)).semana_usado === 0);
t("anular dos veces no hace nada", (await q(`select public.elio_premio_quitar('elio-pago-g') r`))[0].r.quitado === false && (await q(`select public.elio_premio_quitar('no-existe') r`))[0].r.quitado === false);

// ---- Pagos: anular un pago aprobado
const H = await usuario();
const act = (await q(`select public.elio_puente_activar($1,'impulso',1,56.99,'yape','OP123456','Prueba','pet-activar-001') r`, [H]))[0].r;
t("activar con monto deja el aviso «pago» en la cola, con el usuario", (await q(`select count(*)::int n from public.elio_canje_avisos where accion='pago' and pago_ref=$1 and invitado=$2`, ['elio-pago-' + act.pago, H]))[0].n === 1);
const cor = (await q(`select public.elio_puente_activar($1,'impulso',1,0,'cortesia','','Prueba','pet-cortesia-01') r`, [await usuario()]))[0].r;
t("una cortesía (monto 0) no deja aviso", (await q(`select count(*)::int n from public.elio_canje_avisos where pago_ref=$1`, ['elio-pago-' + cor.pago]))[0].n === 0);
t("activar devuelve el id del pago y el monto", act.ok === true && Number.isInteger(act.pago) && Number(act.monto) === 56.99 && (await q(`select public.elio_es_pagado($1) r`, [H]))[0].r === true);
const an = (await q(`select public.elio_puente_anular_pago($1,'devuelto','Prueba','pet-anular-001') r`, [act.pago]))[0].r;
t("anular deja el aviso «pago_anulado»", (await q(`select count(*)::int n from public.elio_canje_avisos where accion='pago_anulado' and pago_ref=$1`, ['elio-pago-' + act.pago]))[0].n === 1);
t("anular pago: estado anulado, ya no cuenta como pagado, pago_ref correcto", an.pago_ref === "elio-pago-" + act.pago
  && (await q(`select estado from public.pagos where id=$1`, [act.pago]))[0].estado === "anulado" && (await q(`select public.elio_es_pagado($1) r`, [H]))[0].r === false);
t("anular con el mismo id_peticion es repetido", (await q(`select public.elio_puente_anular_pago($1,'devuelto','Prueba','pet-anular-001') r`, [act.pago]))[0].r.repetido === true);
t("anular un pago pendiente falla", (await (async () => { const id = (await q(`insert into public.pagos (usuario, plan, monto, operacion) values ($1,'ultra',1,'OP999999') returning id`, [H]))[0].id; return falla(`select public.elio_pago_anular($1,'x')`, [id]); })()).includes("ESTADO"));
t("activar repetido (misma petición) no crea otro pago", (await q(`select public.elio_puente_activar($1,'impulso',1,56.99,'yape','OP123456','Prueba','pet-activar-001') r`, [H]))[0].r.repetido === true);

// ---- Celular por WhatsApp
const W = await usuario();
const v = (await q(`select public.elio_verif_crear($1) r`, [W]))[0].r;
t("código de 6 dígitos", /^[0-9]{6}$/.test(v.codigo));
const HUELLA = "a".repeat(64);
t("confirmar con huella mala falla", (await q(`select public.elio_verif_confirmar($1,'corta','123') r`, [v.codigo]))[0].r.ok === false);
t("confirmar bien guarda huella y 3 últimos", (await q(`select public.elio_verif_confirmar($1,$2,'952') r`, [v.codigo, HUELLA]))[0].r.ok === true
  && (await q(`select public.elio_canje_estado($1) r`, [W]))[0].r.celular.ultimos3 === "952");
t("el código sirve una sola vez", (await q(`select public.elio_verif_confirmar($1,$2,'952') r`, [v.codigo, HUELLA]))[0].r.ok === false);
const W2 = await usuario(); const v2 = (await q(`select public.elio_verif_crear($1) r`, [W2]))[0].r;
await q(`update public.elio_verif_wa set vence = now() - interval '1 second' where usuario=$1`, [W2]);
t("código vencido no sirve", (await q(`select public.elio_verif_confirmar($1,$2,'952') r`, [v2.codigo, HUELLA]))[0].r.ok === false);
const W3 = await usuario(); for (let i = 0; i < 5; i++) await q(`select public.elio_verif_crear($1)`, [W3]);
t("máximo 5 códigos por hora", (await falla(`select public.elio_verif_crear($1)`, [W3])).includes("LIMITE"));
t("estado sin celular verificado", (await q(`select public.elio_canje_estado($1) r`, [W3]))[0].r.celular.verificado === false);
t("estado muestra prueba, premios y ganados", await (async () => { const e = (await q(`select public.elio_canje_estado($1) r`, [A]))[0].r; return e.prueba.activa === false && e.premios.saldo === 0 && e.ganados === 0 && e.pagado === false; })());

// ---- Cola de avisos
const a1 = (await q(`select public.elio_canje_aviso_poner('pago','elio-pago-9','abc') r`))[0].r;
const a2 = (await q(`select public.elio_canje_aviso_poner('pago','elio-pago-9','abc') r`))[0].r;
t("el aviso no se duplica", a1 === a2 && (await q(`select count(*)::int n from public.elio_canje_avisos where pago_ref='elio-pago-9'`))[0].n === 1);
t("pendientes: incluye el aviso", (await q(`select public.elio_canje_avisos_pendientes() r`))[0].r.length >= 1);
await q(`select public.elio_canje_aviso_marcar($1,false)`, [a1]);
t("un reintento fallido suma intentos", (await q(`select intentos n from public.elio_canje_avisos where id=$1`, [a1]))[0].n === 1);
await q(`select public.elio_canje_aviso_marcar($1,true)`, [a1]);
t("al hacerse deja de estar pendiente", !(await q(`select public.elio_canje_avisos_pendientes() r`))[0].r.some((x) => x.id === a1));

// ---- Permisos
t("anon y authenticated no pueden ejecutar nada nuevo ni leer las tablas", (await q(`select has_function_privilege('authenticated','public.elio_prueba_dar(uuid,text,timestamptz,text)','execute') a,
  has_function_privilege('anon','public.elio_verif_confirmar(text,text,text)','execute') b, has_table_privilege('authenticated','public.elio_premios','select') c`))[0] .a === false);
console.log(`\n${ok} bien, ${mal} mal`);
process.exit(mal ? 1 : 0);
