import { AuthSession, DriverProfile } from '../types';

export interface AuthSuccessResult {
  session: AuthSession;
  profilePatch: Partial<DriverProfile>;
}

export async function restoreSessionFromCookies(): Promise<AuthSuccessResult | null> {
  try {
    const response = await fetch('/api/auth/session', {
      method: 'GET',
      credentials: 'include',
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      authenticated?: boolean;
      session?: AuthSession;
      profilePatch?: Partial<DriverProfile>;
    };
    if (!data.authenticated || !data.session) return null;
    return {
      session: data.session,
      profilePatch: data.profilePatch || {},
    };
  } catch {
    return null;
  }
}

export async function loginWithSupabase(params: {
  identifier: string;
  password: string;
}): Promise<AuthSuccessResult> {
  const response = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({
      identifier: params.identifier.trim(),
      password: params.password,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    session?: AuthSession;
    profilePatch?: Partial<DriverProfile>;
    error?: string;
  };

  if (!response.ok || !data.session) {
    throw new Error(data.error || 'Usuario o contraseña incorrectos.');
  }

  return {
    session: data.session,
    profilePatch: data.profilePatch || {},
  };
}

export async function registerWithSupabase(params: {
  username: string;
  phone: string;
  password: string;
  fullName?: string;
  email?: string;
  vehicleType?: string;
  licensePlate?: string;
}): Promise<{
  session: AuthSession | null;
  requiresEmailConfirmation: boolean;
  profilePatch: Partial<DriverProfile>;
}> {
  const response = await fetch('/api/auth/register', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(params),
  });

  const data = (await response.json().catch(() => ({}))) as {
    session?: AuthSession | null;
    requiresEmailConfirmation?: boolean;
    profilePatch?: Partial<DriverProfile>;
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || 'No se pudo completar el registro.');
  }

  return {
    session: data.session || null,
    requiresEmailConfirmation: Boolean(data.requiresEmailConfirmation),
    profilePatch: data.profilePatch || {},
  };
}

export async function updateSupabaseDriverMetadata(
  accessToken: string,
  updates: { fullName?: string; phone?: string }
): Promise<void> {
  await fetch('/api/auth/profile', {
    method: 'PUT',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(updates),
  }).catch(() => {});
}

export async function logoutFromSupabase(accessToken?: string): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
  }).catch(() => {});
}

export async function deactivateRepartidorAccount(accessToken?: string): Promise<void> {
  const response = await fetch('/api/auth/account/deactivate', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
  });

  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
  };

  if (!response.ok) {
    throw new Error(data.error || 'No se pudo desactivar la cuenta en Supabase.');
  }
}
