-- ============================================================================
-- Merqba Delivery Drivers - Esquema SQL para Supabase
-- Ejecutar en: Supabase Dashboard -> SQL Editor -> New query -> Run
-- ============================================================================

-- 1. Tabla de repartidores vinculada a Supabase Auth (auth.users)
create table if not exists public."Repartidores" (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  full_name text,
  email text unique not null,
  phone text,
  vehicle_type text,
  license_plate text,
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_repartidores_username_lower
  on public."Repartidores" (lower(username));

alter table public."Repartidores" enable row level security;

-- Permite buscar email por username al iniciar sesión sin exponer teléfono ni matrícula
revoke all on public."Repartidores" from anon;
grant select (username, email) on public."Repartidores" to anon;
grant select, insert, update on public."Repartidores" to authenticated;

drop policy if exists "Resolver email por username en login" on public."Repartidores";
create policy "Resolver email por username en login"
  on public."Repartidores"
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Repartidor crea su propio perfil" on public."Repartidores";
create policy "Repartidor crea su propio perfil"
  on public."Repartidores"
  for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Repartidor actualiza su propio perfil" on public."Repartidores";
create policy "Repartidor actualiza su propio perfil"
  on public."Repartidores"
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Trigger automático al registrar usuario en auth.users
-- Garantiza que el registro quede en public."Repartidores" incluso con confirmación de correo activa
create or replace function public.handle_new_repartidor()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_username text;
begin
  v_username := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'username'), ''),
    split_part(new.email, '@', 1)
  );

  insert into public."Repartidores" (
    id,
    username,
    full_name,
    email,
    phone,
    vehicle_type,
    license_plate
  )
  values (
    new.id,
    v_username,
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    new.email,
    nullif(trim(new.raw_user_meta_data ->> 'phone'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'vehicle_type'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'license_plate'), '')
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_repartidor on auth.users;
create trigger on_auth_user_created_repartidor
  after insert on auth.users
  for each row
  execute function public.handle_new_repartidor();

-- 2. Tabla de negocios afiliados (solo lectura para el repartidor; gestionada por tiendas/Dokan)
create table if not exists public."NegociosAfiliados" (
  id uuid primary key default gen_random_uuid(),
  repartidor_id uuid not null references public."Repartidores"(id) on delete cascade,
  dokan_vendor_id integer,
  business_name text not null,
  business_email text,
  status text not null default 'active' check (status in ('active', 'pending')),
  created_at timestamptz not null default now()
);

alter table public."NegociosAfiliados" enable row level security;

drop policy if exists "Repartidor ve sus negocios afiliados" on public."NegociosAfiliados";
create policy "Repartidor ve sus negocios afiliados"
  on public."NegociosAfiliados"
  for select
  to authenticated
  using (auth.uid() = repartidor_id);
