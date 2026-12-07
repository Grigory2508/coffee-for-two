-- Права служебной роли на таблицы из 0002 и 0003. Без них сервер получал «permission denied»:
-- падали загрузка кофейни (load) и все команды героя. Supabase не выдаёт эти права сам —
-- каждая новая таблица должна получать grant в своей миграции (см. 0001).
grant usage on schema public to service_role;
grant select, insert, update, delete on public.heroes, public.cup_groups, public.ad_rewards to service_role;
grant usage, select on all sequences in schema public to service_role;
-- Обновить кэш схемы PostgREST, чтобы новые таблицы и права подхватились сразу
notify pgrst, 'reload schema';
