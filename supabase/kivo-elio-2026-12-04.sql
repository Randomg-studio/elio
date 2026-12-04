-- Kivo al día con Elio (4-dic-2026): plan Pro, niveles nuevos, imágenes y bolsa de diseños, Mi historial e íconos.
-- Se corre en el SQL Editor de LOGRIN (owtweebqlmoarbsvtiau). Se puede correr más de una vez.
update kivo_ecosistema set
  que_es = 'Chat de IA para estudiar, investigar y trabajar. 4 niveles: Básico 1.1, Intermedio 2.1, Pro 3.1 y Ultra Pro 4.1, o «Automático», que elige el mejor para tu pedido. Crea imágenes, flyers y logos con solo pedirlo en el chat. Funciones: Mi día, Mi Biblioteca, Mi historial (tus chats con buscador), Trabajos académicos (citas APA 7, Vancouver e ISO 690; no inventa referencias), Modo agente y debates. Bajo cada respuesta: copiar, 👍/👎, rehacer, escuchar y descargar; tu mensaje se puede editar. Solo en Ultra: Mis proyectos (hasta 20, contraseña opcional) y ramas; Ultra es para 2 personas. Elio para Logrin: inventario por foto que confirmas en Logrin. Reseña: https://elio.flexgogroup.com/?resena',
  precios = 'Libre S/ 0: Básico 1.1 y 3 mensajes con Pro 3.1 a la semana, 10 créditos cada 5 h y 40 por semana, 3 fotos por semana en el chat. Plus S/ 56.99 al mes (IGV incluido): Básico, Intermedio y Pro 3.1, 60 cada 5 h y 340 por semana, fotos y PDF, 3 dispositivos. Pro S/ 99.99 al mes (IGV incluido): los 4 niveles, 100 cada 5 h y 540 por semana, 3 dispositivos. Ultra S/ 159.99 al mes (IGV incluido), para 2 personas: los 4 niveles, 150 cada 5 h y 780 por semana (75 y 390 por persona). Prueba de Plus 3 días gratis, una vez. Pago por Yape. Elio para Logrin: el mismo Ultra (S/ 159.99, 2 personas del negocio) conectado a tu Logrin.'
where id = 'elio';

update kivo_ecosistema set
  que_es = 'En Elio, el panel «📊 Mi uso» (menú de tu cuenta o «Ver todo mi uso» en el menú lateral) muestra cuántos créditos te quedan en la ventana de 5 horas y en la semana, cuántas imágenes llevas en el día y en la semana y, en Pro y Ultra, cuántos Diseños Pro del mes te quedan, con la hora exacta en que se renueva cada uno. Elio avisa al llegar al 80 % y al 100 %.'
where id = 'elio-mi-uso';

insert into kivo_ecosistema (id, nombre, que_es, precios, enlace, estado, orden)
select 'elio-imagenes', 'Elio · Crear imágenes y flyers',
  'En Elio pides una imagen, un flyer, afiche, post, logo o invitación escribiéndolo en el chat, por ejemplo «crea un flyer para mi bodega». Para flyers y diseños pone titular y textos en español y no inventa teléfonos, precios ni marcas que no le diste. Las imágenes solo descuentan créditos de la semana, no del cupo de 5 horas. Se guardan en tu cuenta y se descargan. Se necesita cuenta. No crea personas reales sin su permiso, menores de edad ni logos de otras empresas.',
  'Imagen Básica: 8 créditos en Libre y 14 en Plus, Pro y Ultra. Topes por día y semana: Libre 2 y 4, Plus 10 y 24, Pro 20 y 38, Ultra 30 y 55. Diseño Pro (56 créditos, para flyers y diseños) en Pro y Ultra, con una bolsa del mes que no gasta créditos: Pro 20 y Ultra 40 (20 por persona si se comparte); se renueva el día 1 y no se acumula. Ultra también tiene Imagen Pro (22 créditos) e Imagen Pro alta (85, hasta 3 por semana) cuando están disponibles.',
  'https://elio.flexgogroup.com', 'disponible', coalesce((select orden from kivo_ecosistema where id = 'elio-mi-uso'), 100) + 1
on conflict (id) do update set nombre = excluded.nombre, que_es = excluded.que_es, precios = excluded.precios,
  enlace = excluded.enlace, estado = excluded.estado;

update kivo_ecosistema set precios = replace(replace(precios, 'Ultra: 5 por semana', 'Pro: 3 por semana; Ultra: 5 por semana'), 'mínimo 8 en Plus y 20', 'mínimo 8 en Plus y Pro, y 20')
where id = 'elio-debate' and precios not like '%Pro: 3%';
update kivo_ecosistema set precios = replace(precios, 'Plus 5 y Ultra 10', 'Plus 5, Pro 8 y Ultra 10')
where id = 'elio-tema-tesis' and precios not like '%Pro 8%';
update kivo_ecosistema set precios = replace(precios, 'Solo en Ultra: 10 por semana.', 'Pro: 5 por semana; Ultra: 10 por semana.')
where id = 'elio-investigar';
update kivo_ecosistema set que_es = replace(que_es, 'En Plus y Ultra', 'En Plus, Pro y Ultra')
where id in ('elio-archivos', 'elio-datos');
update kivo_ecosistema set que_es = replace(que_es, '4 en Plus y 6 en Ultra', '4 en Plus, 5 en Pro y 6 en Ultra')
where id = 'elio-app';

insert into kivo_eco_evals (pregunta, debe)
select '¿Elio puede crear un flyer para mi negocio?', array['flyer', '56']
where not exists (select 1 from kivo_eco_evals where pregunta = '¿Elio puede crear un flyer para mi negocio?');

select * from kivo_eco_revisar();
