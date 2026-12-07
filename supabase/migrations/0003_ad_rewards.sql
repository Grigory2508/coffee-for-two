-- Просмотры рекламы AdsGram за награду: строку пишет колбэк AdsGram (reward URL),
-- герой тратит её на возврат серии сундучков.
create table if not exists ad_rewards (
  id bigint generated always as identity primary key,
  user_id bigint not null,
  created_at timestamptz not null default now(),
  used boolean not null default false
);
create index if not exists ad_rewards_user on ad_rewards (user_id, used, created_at desc);
alter table ad_rewards enable row level security;
grant select, insert, update, delete on public.ad_rewards to service_role;
grant usage, select on all sequences in schema public to service_role;
