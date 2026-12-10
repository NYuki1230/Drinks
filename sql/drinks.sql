-- Drinks の表(drinks_master / drinks_records / drinks_comment)。Books・Cinema・Wardrobe・Cards と同じ Supabase プロジェクトに足す。
-- Supabase の SQL Editor で、全体を1回実行する。実行したら、このファイルを「実行済みの控え」として残す。

-- お酒のマスタ
create table public.drinks_master (
  id         text primary key default gen_random_uuid()::text,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null,
  volume_ml  numeric not null check (volume_ml > 0),
  abv        numeric not null check (abv >= 0 and abv <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name, volume_ml)   -- 名前と容量の両方が同じお酒は登録できない
);
create index drinks_master_user_id_idx on public.drinks_master (user_id);

-- 記録(お酒 drink / 飲まなかった日 no_drinks)。お酒の情報は、記録した時点の写しを持つ
create table public.drinks_records (
  id         text primary key default gen_random_uuid()::text,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('drink', 'no_drinks')),
  date       date not null check (date >= date '2026-12-01'),
  drink_id   text,
  name       text,
  volume_ml  numeric,
  abv        numeric,
  count      numeric check (count > 0 and count * 2 = floor(count * 2)),   -- 0.5 刻み
  grams      numeric,
  memo       text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind = 'no_drinks' or (name is not null and volume_ml is not null and abv is not null and count is not null and grams is not null))
);
create index drinks_records_user_id_idx on public.drinks_records (user_id);
create index drinks_records_date_idx on public.drinks_records (user_id, date);
-- No Drinks は1日1件まで
create unique index drinks_records_no_drinks_once on public.drinks_records (user_id, date) where kind = 'no_drinks';

-- Claude Comment(1人1行)
create table public.drinks_comment (
  user_id      uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  text         text not null default '',
  generated_at timestamptz,
  updated_at   timestamptz not null default now()
);

-- 権限: ログインした人(authenticated)だけに許す。新しい表には、権限が自動では付かない。
grant select, insert, update, delete on public.drinks_master  to authenticated;
grant select, insert, update, delete on public.drinks_records to authenticated;
grant select, insert, update, delete on public.drinks_comment to authenticated;

-- ルール(Row Level Security): ログインした本人の行だけ読み書きできる
alter table public.drinks_master  enable row level security;
alter table public.drinks_records enable row level security;
alter table public.drinks_comment enable row level security;

create policy "own rows: select" on public.drinks_master for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows: insert" on public.drinks_master for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own rows: update" on public.drinks_master for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows: delete" on public.drinks_master for delete to authenticated using ((select auth.uid()) = user_id);

create policy "own rows: select" on public.drinks_records for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows: insert" on public.drinks_records for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own rows: update" on public.drinks_records for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows: delete" on public.drinks_records for delete to authenticated using ((select auth.uid()) = user_id);

create policy "own rows: select" on public.drinks_comment for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows: insert" on public.drinks_comment for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own rows: update" on public.drinks_comment for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows: delete" on public.drinks_comment for delete to authenticated using ((select auth.uid()) = user_id);
