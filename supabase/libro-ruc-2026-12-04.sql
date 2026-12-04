-- RUC del proveedor en el Libro de Reclamaciones de Elio (4-dic-2026). Se corre en el SQL Editor de ELIO (dpipmmocrooizngopayz).
-- Se puede correr más de una vez.
update public.libro_proveedor set ruc = '10701803472', actualizado = now() where id = 1;
select (select ruc = '10701803472' from public.libro_proveedor where id = 1) as ruc_ok,
       (public.elio_libro_proveedor() ->> 'ruc') = '10701803472' as libro_lo_muestra;
