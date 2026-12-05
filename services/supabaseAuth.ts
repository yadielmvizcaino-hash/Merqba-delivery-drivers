import { AffiliatedBusiness, AuthSession, DriverProfile } from '../types';
import { getSupabaseConfig, getSupabaseHeaders } from './supabaseClientConfig';

interface SupabaseAuthResponse {
  access_token?: string;
  user?: {
    id: string;
    email?: string;
    user_metadata?: {
      username?: string;
      full_name?: string;
      phone?: string;
      vehicle_type?: string;
      license_plate?: string;
      avatar_url?: string;
    };
  };
  error_description?: string;
  msg?: string;
  message?: string;
}

function mapSupabaseUserToProfilePatch(
  user: NonNullable<SupabaseAuthResponse['user']>,
  fallbackUsername?: string
): Partial<DriverProfile> {
  const meta = user.user_metadata || {};
  return {
    id: user.id,
    username: meta.username || fallbackUsername,
    name: meta.full_name || meta.username || user.email?.split('@')[0] || 'Repartidor',
    email: user.email || '',
    phone: meta.phone || '',
    vehicleType: meta.vehicle_type,
    licensePlate: meta.license_plate,
    ...(meta.avatar_url ? { avatar: meta.avatar_url } : {}),
  };
}

async function resolveUsernameToEmail(username: string): Promise<string | null> {
  const config = getSupabaseConfig();
  if (!config) return null;

  try {
    const res = await fetch(
      `${config.baseUrl}/rest/v1/Repartidores?username=ilike.${encodeURIComponent(username.trim())}&select=email&limit=1`,
      { headers: getSupabaseHeaders(config.key) }
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ email?: string }>;
    return rows?.[0]?.email || null;
  } catch {
    return null;
  }
}

async function fetchDriverTableProfile(
  userId: string,
  accessToken: string
): Promise<Partial<DriverProfile>> {
  const config = getSupabaseConfig();
  if (!config || !accessToken || !userId) return {};

  try {
    const res = await fetch(
      `${config.baseUrl}/rest/v1/Repartidores?id=eq.${encodeURIComponent(userId)}&select=username,full_name,phone,vehicle_type,license_plate&limit=1`,
      {
        headers: {
          apikey: config.key,
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
    if (!res.ok) return {};
    const rows = (await res.json()) as Array<{
      username?: string;
      full_name?: string;
      phone?: string;
      vehicle_type?: string;
      license_plate?: string;
    }>;
    const row = rows?.[0];
    if (!row) return {};
    return {
      ...(row.username ? { username: row.username } : {}),
      ...(row.full_name ? { name: row.full_name } : {}),
      ...(row.phone ? { phone: row.phone } : {}),
      ...(row.vehicle_type ? { vehicleType: row.vehicle_type } : {}),
      ...(row.license_plate ? { licensePlate: row.license_plate } : {}),
    };
  } catch {
    return {};
  }
}

async function fetchAffiliatedBusinessesForDriver(
  userId: string,
  accessToken: string
): Promise<AffiliatedBusiness[]> {
  const config = getSupabaseConfig();
  if (!config || !accessToken || !userId) return [];

  try {
    const res = await fetch(
      `${config.baseUrl}/rest/v1/NegociosAfiliados?repartidor_id=eq.${encodeURIComponent(userId)}&select=id,business_name,business_email,status&order=created_at.desc`,
      {
        headers: {
          apikey: config.key,
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{
      id: string;
      business_name: string;
      business_email?: string | null;
      status: 'active' | 'pending';
    }>;
    return rows.map((r) => ({
      id: r.id,
      name: r.business_name,
      email: r.business_email || undefined,
      status: r.status === 'pending' ? 'pending' : 'active',
    }));
  } catch {
    return [];
  }
}

export async function loginWithSupabase(params: {
  identifier: string;
  password: string;
}): Promise<{ session: AuthSession; profilePatch: Partial<DriverProfile> }> {
  const config = getSupabaseConfig();
  if (!config) {
    throw new Error('La configuración de Supabase no está disponible.');
  }

  const identifier = params.identifier.trim();
  let emailToUse = identifier;

  if (!identifier.includes('@')) {
    const resolvedEmail = await resolveUsernameToEmail(identifier);
    if (!resolvedEmail) {
      throw new Error(
        'No encontramos ese nombre de usuario en Supabase. Ingresa el correo asociado a tu cuenta.'
      );
    }
    emailToUse = resolvedEmail;
  }

  const response = await fetch(`${config.baseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: getSupabaseHeaders(config.key, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      email: emailToUse,
      password: params.password,
    }),
  });

  const data = (await response.json()) as SupabaseAuthResponse;

  if (!response.ok || !data.access_token || !data.user) {
    const rawMsg = (data.error_description || data.msg || data.message || '').toLowerCase();
    if (rawMsg.includes('email not confirmed')) {
      throw new Error(
        'Tu cuenta aún requiere confirmación de correo. Revisa tu bandeja de entrada antes de iniciar sesión.'
      );
    }
    throw new Error('Usuario o contraseña incorrectos.');
  }

  const [tablePatch, affiliatedBusinesses] = await Promise.all([
    fetchDriverTableProfile(data.user.id, data.access_token),
    fetchAffiliatedBusinessesForDriver(data.user.id, data.access_token),
  ]);

  const username =
    tablePatch.username ||
    data.user.user_metadata?.username ||
    (!identifier.includes('@') ? identifier : data.user.email?.split('@')[0] || 'repartidor');

  return {
    session: {
      accessToken: data.access_token,
      userId: data.user.id,
      username,
      email: data.user.email || emailToUse,
    },
    profilePatch: {
      ...mapSupabaseUserToProfilePatch(data.user, username),
      ...tablePatch,
      affiliatedBusinesses,
    },
  };
}

export async function registerWithSupabase(params: {
  username: string;
  fullName: string;
  email: string;
  phone: string;
  password: string;
  vehicleType?: string;
  licensePlate?: string;
}): Promise<{
  session: AuthSession | null;
  requiresEmailConfirmation: boolean;
  profilePatch: Partial<DriverProfile>;
}> {
  const config = getSupabaseConfig();
  if (!config) {
    throw new Error('La configuración de Supabase no está disponible.');
  }

  const cleanUsername = params.username.trim();
  const cleanEmail = params.email.trim().toLowerCase();

  const response = await fetch(`${config.baseUrl}/auth/v1/signup`, {
    method: 'POST',
    headers: getSupabaseHeaders(config.key, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      email: cleanEmail,
      password: params.password,
      data: {
        username: cleanUsername,
        full_name: params.fullName.trim(),
        phone: params.phone.trim(),
        vehicle_type: params.vehicleType || '',
        license_plate: params.licensePlate || '',
      },
    }),
  });

  const data = (await response.json()) as SupabaseAuthResponse & { id?: string };

  if (!response.ok) {
    const rawMsg = (data.error_description || data.msg || data.message || '').toLowerCase();
    if (rawMsg.includes('already registered') || rawMsg.includes('user already exists')) {
      throw new Error('Ese correo electrónico ya está registrado en Supabase.');
    }
    if (rawMsg.includes('password')) {
      throw new Error('La contraseña debe tener al menos 6 caracteres.');
    }
    throw new Error(data.msg || data.message || 'No se pudo completar el registro en Supabase.');
  }

  const userId = data.user?.id || data.id || '';
  const accessToken = data.access_token || '';

  // Best-effort sync to public."Repartidores" table if created in Supabase
  if (userId) {
    fetch(`${config.baseUrl}/rest/v1/Repartidores`, {
      method: 'POST',
      headers: {
        apikey: config.key,
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        id: userId,
        username: cleanUsername,
        full_name: params.fullName.trim(),
        email: cleanEmail,
        phone: params.phone.trim(),
        vehicle_type: params.vehicleType || null,
        license_plate: params.licensePlate || null,
      }),
    }).catch(() => {});
  }

  const profilePatch: Partial<DriverProfile> = {
    id: userId || 'driver-registered',
    username: cleanUsername,
    name: params.fullName.trim(),
    email: cleanEmail,
    phone: params.phone.trim(),
    vehicleType: params.vehicleType,
    licensePlate: params.licensePlate,
  };

  if (accessToken && userId) {
    return {
      session: {
        accessToken,
        userId,
        username: cleanUsername,
        email: cleanEmail,
      },
      requiresEmailConfirmation: false,
      profilePatch,
    };
  }

  return {
    session: null,
    requiresEmailConfirmation: true,
    profilePatch,
  };
}

export async function updateSupabaseDriverMetadata(
  accessToken: string,
  updates: { fullName?: string; phone?: string }
): Promise<void> {
  const config = getSupabaseConfig();
  if (!config || !accessToken) return;

  const res = await fetch(`${config.baseUrl}/auth/v1/user`, {
    method: 'PUT',
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      data: {
        ...(updates.fullName !== undefined ? { full_name: updates.fullName } : {}),
        ...(updates.phone !== undefined ? { phone: updates.phone } : {}),
      },
    }),
  });

  if (res.ok) {
    const userJson = (await res.json().catch(() => null)) as { id?: string } | null;
    if (userJson?.id) {
      fetch(`${config.baseUrl}/rest/v1/Repartidores?id=eq.${encodeURIComponent(userJson.id)}`, {
        method: 'PATCH',
        headers: {
          apikey: config.key,
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          ...(updates.fullName !== undefined ? { full_name: updates.fullName } : {}),
          ...(updates.phone !== undefined ? { phone: updates.phone } : {}),
          updated_at: new Date().toISOString(),
        }),
      }).catch(() => {});
    }
  }
}

export async function logoutFromSupabase(accessToken: string): Promise<void> {
  const config = getSupabaseConfig();
  if (!config || !accessToken) return;

  await fetch(`${config.baseUrl}/auth/v1/logout`, {
    method: 'POST',
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${accessToken}`,
    },
  }).catch(() => {});
}
