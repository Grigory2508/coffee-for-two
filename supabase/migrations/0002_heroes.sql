-- Герой-сотрудник: живёт вне кофейни и переходит вместе с игроком.
-- Кошелёк, опыт, инвентарь, дом, питомец, серия входов, Кубок барист — всё здесь (jsonb).
create table if not exists public.heroes (
  user_id     bigint      primary key,
  state       jsonb       not null,
  version     integer     not null default 0,
  updated_at  timestamptz not null default now()
);

-- Группы Кубка барист: одна смена (seed) на группу, результаты участников и ботов.
create table if not exists public.cup_groups (
  id          bigserial   primary key,
  league      integer     not null,
  seed        integer     not null,
  created_at  timestamptz not null default now(),
  results     jsonb       not null default '[]'::jsonb,
  closed      boolean     not null default false
);

create index if not exists cup_groups_open_idx on public.cup_groups (league, closed, created_at);

alter table public.heroes enable row level security;
alter table public.cup_groups enable row level security;

-- Сервер ходит служебной ролью: без grant таблицы ему недоступны (см. 0004)
grant select, insert, update, delete on public.heroes, public.cup_groups to service_role;
grant usage, select on sequence public.cup_groups_id_seq to service_role;
