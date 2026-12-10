create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  amount numeric(12, 2) not null,
  category text not null,
  description text,
  -- The API always sends a date worked out in the user's time zone. This default
  -- only covers rows inserted by hand, for example in the SQL editor.
  expense_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint expenses_amount_positive check (amount > 0 and amount <> 'NaN'::numeric),
  constraint expenses_category_valid check (
    category in ('Food', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Other')
  ),
  constraint expenses_description_length check (char_length(description) <= 200)
);

create index expenses_user_id_expense_date_idx on public.expenses (user_id, expense_date);

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger expenses_set_updated_at
before update on public.expenses
for each row execute function public.set_updated_at();

-- All access goes through the FastAPI backend, which connects as the table owner.
-- RLS with no policies, plus revoked grants, closes Supabase's public Data API.
alter table public.expenses enable row level security;
revoke all on table public.expenses from anon, authenticated;
