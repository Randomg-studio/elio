-- Kivo al día: diseños de nivel agencia y logos con 4 propuestas en Elio (4-dic-2026).
-- Se corre en el SQL Editor de LOGRIN (owtweebqlmoarbsvtiau). Se puede correr más de una vez.
update kivo_ecosistema set
  que_es = 'En Elio pides una imagen, un flyer, afiche, post, logo o invitación escribiéndolo en el chat, por ejemplo «crea un flyer para mi pollería». Los flyers salen con diseño de agencia según el rubro: titular grande, foto del producto con impacto y textos en español, sin inventar teléfonos, precios ni marcas. Para un logo primero te pide el nombre de tu negocio y luego te muestra 4 propuestas: emblema, monograma, tipográfico y combinado. Las imágenes solo descuentan créditos de la semana. Se guardan en tu cuenta y se descargan. No crea personas reales sin su permiso, menores de edad ni logos de otras empresas.'
where id = 'elio-imagenes';

insert into kivo_eco_evals (pregunta, debe)
select '¿Elio puede hacer el logo de mi negocio?', array['nombre', '4']
where not exists (select 1 from kivo_eco_evals where pregunta = '¿Elio puede hacer el logo de mi negocio?');

select (select char_length(que_es) <= 700 from kivo_ecosistema where id = 'elio-imagenes') as largo_ok,
       (select que_es like '%4 propuestas%' from kivo_ecosistema where id = 'elio-imagenes') as logos_ok,
       (select count(*) = 1 from kivo_eco_evals where pregunta = '¿Elio puede hacer el logo de mi negocio?') as eval_ok;
