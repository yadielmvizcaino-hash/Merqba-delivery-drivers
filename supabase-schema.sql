-- ============================================================================
-- Merqba Delivery Drivers - Esquema SQL para Supabase
-- Ejecutar en: Supabase Dashboard -> SQL Editor -> New query -> Run
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- 1. Tabla de repartidores (registro directo con nombre de usuario, teléfono y contraseña)
create table if not exists public."Repartidores" (
  id uuid primary key default gen_random_uuid(),
  username text unique not null,
  full_name text,
  email text unique,
  phone text,
  password_hash text,
  auth_token uuid not null default gen_random_uuid(),
  vehicle_type text,
  license_plate text,
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Ajustes idempotentes si la tabla ya existía de una versión anterior
alter table public."Repartidores" drop constraint if exists "Repartidores_id_fkey";
alter table public."Repartidores" alter column id set default gen_random_uuid();
alter table public."Repartidores" alter column email drop not null;
alter table public."Repartidores" add column if not exists password_hash text;
alter table public."Repartidores" add column if not exists auth_token uuid not null default gen_random_uuid();

create index if not exists idx_repartidores_username_lower
  on public."Repartidores" (lower(username));

alter table public."Repartidores" enable row level security;

-- Bloquear lectura directa de password_hash / auth_token / datos privados desde anon
revoke all on public."Repartidores" from anon;
revoke all on public."Repartidores" from authenticated;
grant select (id, username, full_name, phone, vehicle_type, license_plate, is_available, created_at)
  on public."Repartidores" to authenticated;

drop policy if exists "Resolver email por username en login" on public."Repartidores";
drop policy if exists "Repartidor crea su propio perfil" on public."Repartidores";
drop policy if exists "Repartidor actualiza su propio perfil" on public."Repartidores";
drop policy if exists "Repartidor ve su propio perfil" on public."Repartidores";

create policy "Repartidor ve su propio perfil"
  on public."Repartidores"
  for select
  to authenticated
  using (auth.uid() = id);

create policy "Repartidor actualiza su propio perfil"
  on public."Repartidores"
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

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

-- 3. Funciones RPC seguras para registro, login y sesión sin correo electrónico

create or replace function public.register_repartidor(
  p_username text,
  p_phone text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_username text := trim(coalesce(p_username, ''));
  v_phone text := trim(coalesce(p_phone, ''));
  v_row public."Repartidores"%rowtype;
begin
  if v_username = '' or position('@' in v_username) > 0 then
    raise exception 'Usa un nombre de usuario válido, sin correo electrónico.';
  end if;
  if char_length(v_username) < 3 then
    raise exception 'El nombre de usuario debe tener al menos 3 caracteres.';
  end if;
  if v_phone = '' then
    raise exception 'Ingresa tu número de teléfono.';
  end if;
  if coalesce(char_length(p_password), 0) < 6 then
    raise exception 'La contraseña debe tener al menos 6 caracteres.';
  end if;

  if exists (select 1 from public."Repartidores" where lower(username) = lower(v_username)) then
    raise exception 'Ese nombre de usuario ya está registrado.';
  end if;

  insert into public."Repartidores" (
    id,
    username,
    full_name,
    phone,
    password_hash
  )
  values (
    gen_random_uuid(),
    v_username,
    v_username,
    v_phone,
    crypt(p_password, gen_salt('bf'))
  )
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'username', v_row.username,
    'full_name', coalesce(v_row.full_name, v_row.username),
    'phone', coalesce(v_row.phone, ''),
    'auth_token', v_row.auth_token,
    'affiliatedBusinesses', '[]'::jsonb
  );
end;
$$;

create or replace function public.login_repartidor(
  p_username text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_username text := trim(coalesce(p_username, ''));
  v_row public."Repartidores"%rowtype;
  v_businesses jsonb;
begin
  select *
    into v_row
    from public."Repartidores"
   where lower(username) = lower(v_username)
   limit 1;

  if not found or v_row.password_hash is null then
    return null;
  end if;

  if v_row.password_hash <> crypt(coalesce(p_password, ''), v_row.password_hash) then
    return null;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', n.id,
        'name', n.business_name,
        'email', n.business_email,
        'status', n.status
      ) order by n.created_at desc
    ),
    '[]'::jsonb
  )
  into v_businesses
  from public."NegociosAfiliados" n
  where n.repartidor_id = v_row.id;

  return jsonb_build_object(
    'id', v_row.id,
    'username', v_row.username,
    'full_name', coalesce(v_row.full_name, v_row.username),
    'phone', coalesce(v_row.phone, ''),
    'vehicle_type', v_row.vehicle_type,
    'license_plate', v_row.license_plate,
    'auth_token', v_row.auth_token,
    'affiliatedBusinesses', v_businesses
  );
end;
$$;

create or replace function public.get_repartidor_session_data(
  p_repartidor_id uuid,
  p_auth_token uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public."Repartidores"%rowtype;
  v_businesses jsonb;
begin
  select *
    into v_row
    from public."Repartidores"
   where id = p_repartidor_id
     and auth_token = p_auth_token
   limit 1;

  if not found then
    return null;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', n.id,
        'name', n.business_name,
        'email', n.business_email,
        'status', n.status
      ) order by n.created_at desc
    ),
    '[]'::jsonb
  )
  into v_businesses
  from public."NegociosAfiliados" n
  where n.repartidor_id = v_row.id;

  return jsonb_build_object(
    'id', v_row.id,
    'username', v_row.username,
    'full_name', coalesce(v_row.full_name, v_row.username),
    'phone', coalesce(v_row.phone, ''),
    'vehicle_type', v_row.vehicle_type,
    'license_plate', v_row.license_plate,
    'affiliatedBusinesses', v_businesses
  );
end;
$$;

create or replace function public.update_repartidor_profile(
  p_repartidor_id uuid,
  p_auth_token uuid,
  p_full_name text default null,
  p_phone text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public."Repartidores"
     set full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
         phone = coalesce(p_phone, phone),
         updated_at = now()
   where id = p_repartidor_id
     and auth_token = p_auth_token;
  return found;
end;
$$;

grant execute on function public.register_repartidor(text, text, text) to anon, authenticated;
grant execute on function public.login_repartidor(text, text) to anon, authenticated;
grant execute on function public.get_repartidor_session_data(uuid, uuid) to anon, authenticated;
grant execute on function public.update_repartidor_profile(uuid, uuid, text, text) to anon, authenticated;
