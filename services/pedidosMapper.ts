import { Coordinates, Order, OrderStatus, PedidoRow } from '../types';
import supabaseAppletConfig from '../supabase-applet-config.json';

// Approximate municipal centroids in Havana & Cuba for routing when coordinates are not stored in `Pedidos`
const MUNICIPALITY_COORDS: Record<string, Coordinates> = {
  'Plaza de la Revolución': { lat: 23.1368, lng: -82.3816 },
  'Vedado': { lat: 23.1368, lng: -82.3816 },
  'Playa': { lat: 23.1189, lng: -82.4223 },
  'Miramar': { lat: 23.1189, lng: -82.4223 },
  'La Habana Vieja': { lat: 23.1386, lng: -82.3552 },
  'Habana Vieja': { lat: 23.1386, lng: -82.3552 },
  'Centro Habana': { lat: 23.1404, lng: -82.3734 },
  'Marianao': { lat: 23.0855, lng: -82.4285 },
  'Cerro': { lat: 23.1136, lng: -82.3666 },
  'Diez de Octubre': { lat: 23.0972, lng: -82.3594 },
  'Boyeros': { lat: 23.0072, lng: -82.4017 },
  'La Lisa': { lat: 23.0258, lng: -82.4631 },
  'Guanabacoa': { lat: 23.1236, lng: -82.3008 },
  'La Habana del Este': { lat: 23.1569, lng: -82.2972 },
  'Regla': { lat: 23.1256, lng: -82.3319 },
  'Cotorro': { lat: 23.0267, lng: -82.2475 },
  'Arroyo Naranjo': { lat: 23.0389, lng: -82.3328 },
  'San Miguel del Padrón': { lat: 23.0964, lng: -82.3267 },
  // Villa Clara municipalities
  'Santa Clara': { lat: 22.4069, lng: -79.9647 },
  'Sagua la Grande': { lat: 22.8089, lng: -80.0708 },
  'Caibarién': { lat: 22.5158, lng: -79.4722 },
  'Caibarien': { lat: 22.5158, lng: -79.4722 },
  'Encrucijada': { lat: 22.6172, lng: -79.8661 },
  'Placetas': { lat: 22.3158, lng: -79.6544 },
  'Remedios': { lat: 22.4922, lng: -79.5456 },
  'Camajuaní': { lat: 22.4681, lng: -79.7236 },
  'Manicaragua': { lat: 22.1503, lng: -79.9761 },
  'Ranchuelo': { lat: 22.3361, lng: -80.1128 },
  'Santo Domingo': { lat: 22.5836, lng: -80.2383 },
};

const DEFAULT_COORDS: Coordinates = { lat: 22.4069, lng: -79.9647 };

const SHOP_DIRECTORY: Record<string, { address: string; municipality: string; coords: Coordinates }> = {
  'Almacén Central': {
    address: 'Almacén Central, Calle 23 #456, Vedado, La Habana',
    municipality: 'Plaza de la Revolución',
    coords: { lat: 23.1368, lng: -82.3816 },
  },
  'Tienda Electro': {
    address: 'Tienda Electro, Obispo #302, La Habana Vieja',
    municipality: 'La Habana Vieja',
    coords: { lat: 23.1386, lng: -82.3552 },
  },
  'Mercado 3ra y 70': {
    address: 'Mercado 3ra y 70, Miramar, Playa',
    municipality: 'Playa',
    coords: { lat: 23.1044, lng: -82.4385 },
  },
  'Restaurante El Vedado': {
    address: 'Calle 17 #214 e/ J y K, Vedado, La Habana',
    municipality: 'Plaza de la Revolución',
    coords: { lat: 23.1389, lng: -82.3852 },
  },
};

export function mapPedidoStatusToOrderStatus(status: string | null | undefined): OrderStatus {
  const normalized = (status || '').toLowerCase().trim().replace(/^wc-/, '');
  switch (normalized) {
    case 'accepted':
    case 'aceptado':
      return OrderStatus.ACCEPTED;
    case 'in_transit':
    case 'on-way':
    case 'out-for-delivery':
    case 'en camino':
    case 'en_camino':
      return OrderStatus.IN_TRANSIT;
    case 'delivered':
    case 'entregado':
      return OrderStatus.DELIVERED;
    case 'completed':
    case 'completado':
      return OrderStatus.COMPLETED;
    case 'cancelled':
    case 'canceled':
    case 'cancelado':
    case 'refunded':
    case 'failed':
      return OrderStatus.CANCELLED;
    case 'pending':
    case 'pendiente':
    case 'processing':
    case 'procesando':
    case 'on-hold':
    default:
      return OrderStatus.PENDING;
  }
}

export function mapOrderStatusToPedidoStatus(status: OrderStatus): string {
  switch (status) {
    case OrderStatus.PENDING:
      return 'processing';
    case OrderStatus.ACCEPTED:
      return 'accepted';
    case OrderStatus.IN_TRANSIT:
      return 'in_transit';
    case OrderStatus.DELIVERED:
      return 'delivered';
    case OrderStatus.COMPLETED:
      return 'completed';
    case OrderStatus.CANCELLED:
      return 'cancelled';
  }
}

export function isExpressShippingMethod(methodTitle?: string | null): boolean {
  if (!methodTitle) return false;
  return methodTitle.toLowerCase().includes('express');
}

export function isLocalPickupShippingMethod(methodTitle?: string | null): boolean {
  if (!methodTitle) return false;
  const normalized = methodTitle
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return normalized.includes('recogida local') || normalized.includes('local pickup');
}

function formatPersonName(first?: string | null, last?: string | null): string {
  return [first, last].filter(Boolean).join(' ').trim();
}

function buildDeliveryAddress(row: PedidoRow): string {
  const city = row.shipping_city || row.billing_city;
  const shippingParts = [
    row.shipping_address_1,
    row.shipping_address_2,
    city,
    row.shipping_state,
  ].filter((part) => Boolean(part && part.trim()));

  if (row.shipping_address_1?.trim() && shippingParts.length > 0) {
    return shippingParts.join(', ');
  }

  const billingParts = [
    row.billing_address_1,
    row.billing_address_2,
    row.billing_city,
    row.billing_state,
  ].filter((part) => Boolean(part && part.trim()));

  if (billingParts.length > 0) {
    return billingParts.join(', ');
  }

  return shippingParts.length > 0 ? shippingParts.join(', ') : 'Dirección no especificada';
}

export function mapPedidoRowToOrder(row: PedidoRow): Order {
  const shopName = row.line_item_shop_name || row.shipping_company || row.billing_company || 'Comercio Merqba';
  const shopInfo = SHOP_DIRECTORY[shopName];

  const deliveryMunicipality = row.shipping_city || row.billing_city || undefined;
  const pickupMunicipality = shopInfo?.municipality || row.billing_city || 'Santa Clara';

  const pickupAddress =
    shopInfo?.address ||
    [shopName, row.billing_city, row.billing_state].filter((p) => Boolean(p && p.trim())).join(', ');

  const pickupCoords =
    shopInfo?.coords ||
    (pickupMunicipality && MUNICIPALITY_COORDS[pickupMunicipality]) ||
    DEFAULT_COORDS;

  const deliveryCoords =
    (deliveryMunicipality && MUNICIPALITY_COORDS[deliveryMunicipality]) ||
    DEFAULT_COORDS;

  const shippingName = formatPersonName(row.shipping_first_name, row.shipping_last_name);
  const billingName = formatPersonName(row.billing_first_name, row.billing_last_name);
  const customerName = shippingName || billingName || `Cliente #${row.customer_id ?? row.id}`;
  const customerPhone = row.shipping_phone || row.billing_phone || '';

  const quantity = row.line_item_quantity && row.line_item_quantity > 0 ? row.line_item_quantity : 1;
  const itemPrice =
    row.line_item_total_item ??
    row.line_item_total ??
    row.total ??
    0;

  const rawMethodTitle = row['Tipo de envío']?.trim() || row.line_item_method_title?.trim() || '';
  const methodTitle = rawMethodTitle || 'Envío estándar';
  const express = isExpressShippingMethod(methodTitle);

  const earnings =
    row.shipping_total !== null && row.shipping_total !== undefined
      ? Number(row.shipping_total)
      : express
      ? 12.0
      : 5.0;

  const parsedDate = row.date_created ? new Date(row.date_created.replace(' ', 'T')) : null;
  const createdAt = parsedDate && !isNaN(parsedDate.getTime())
    ? parsedDate.toISOString()
    : new Date().toISOString();

  return {
    id: String(row.id),
    orderNumber: `#WC-${row.id}`,
    status: mapPedidoStatusToOrderStatus(row.status),
    currency: (row.currency || 'USD').trim(),
    earnings,
    orderTotal: Number(row.total ?? itemPrice),
    discountTotal: Number(row.discount_total ?? 0),
    totalTax: Number(row.total_tax ?? 0),
    paymentMethod: row.payment_method_title || undefined,
    shippingMethodTitle: methodTitle,
    dokanCommissionRate: row.line_item_dokan_commission_rate ?? undefined,
    pickupAddress,
    storeName: shopName,
    pickupCoords,
    deliveryAddress: buildDeliveryAddress(row),
    deliveryCoords,
    deliveryNotes: row.customer_note || undefined,
    distance: `${(1.5 + ((row.id % 5) * 0.8)).toFixed(1)} km`,
    customer: {
      id: String(row.customer_id ?? row.id),
      name: customerName,
      phone: customerPhone,
      email: row.billing_email || undefined,
    },
    items: [
      {
        id: `${row.id}-${row.line_item_product_id ?? 1}`,
        productId: row.line_item_product_id,
        variationId: row.line_item_variation_id,
        name: row.line_item_product_name || 'Producto del pedido',
        quantity,
        price: Number(itemPrice),
        tax: Number(row.line_item_total_tax ?? 0),
        image: row.line_item_image_url || undefined,
      },
    ],
    createdAt,
    datePaid: row.date_paid,
    dateCompleted: row.date_completed,
    zone: deliveryMunicipality || row.shipping_state || undefined,
    pickupMunicipality,
    deliveryMunicipality,
    shipmentMethod: express ? 'envío express' : 'standard',
    rawPedido: row,
  };
}

export function mapPedidosToOrders(rows: PedidoRow[]): Order[] {
  return rows
    .filter((row) => !isLocalPickupShippingMethod(row['Tipo de envío'] || row.line_item_method_title))
    .map(mapPedidoRowToOrder);
}

function sanitizeEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim().replace(/^["']|["']$/g, '');
  const eqMatch = val.match(/^[A-Z0-9_]+=(.+)$/i);
  if (eqMatch) {
    val = eqMatch[1].trim().replace(/^["']|["']$/g, '');
  }
  return val;
}

function getSupabaseRestBaseUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');
}

function getSupabaseConfig(): { baseUrl: string; key: string } | null {
  const rawUrl =
    sanitizeEnvValue(import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
    sanitizeEnvValue(supabaseAppletConfig?.supabaseUrl);
  const rawKey =
    sanitizeEnvValue(import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
    sanitizeEnvValue(supabaseAppletConfig?.publishableKey);

  if (!rawUrl || !rawKey) return null;

  const baseUrl = getSupabaseRestBaseUrl(rawUrl);
  if (!/^https?:\/\//i.test(baseUrl)) return null;

  return { baseUrl, key: rawKey };
}

function getSupabaseHeaders(supabaseKey: string, extraHeaders: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: supabaseKey,
    ...extraHeaders,
  };
  if (supabaseKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${supabaseKey}`;
  }
  return headers;
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

// Supabase REST API connector for `public."Pedidos"` using VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY
export async function fetchPedidosFromSupabase(): Promise<Order[] | null> {
  const config = getSupabaseConfig();
  if (!config) return null;

  const response = await fetch(
    `${config.baseUrl}/rest/v1/Pedidos?select=*&order=date_created.desc.nullslast,id.desc`,
    {
      headers: getSupabaseHeaders(config.key),
    }
  );

  if (!response.ok) {
    throw new Error(`Error al consultar Pedidos (${response.status})`);
  }

  const rows: PedidoRow[] = await response.json();
  return mapPedidosToOrders(rows);
}

export async function updatePedidoStatusInSupabase(orderId: string, newStatus: OrderStatus): Promise<boolean> {
  const config = getSupabaseConfig();
  if (!config) return false;

  const pedidoStatus = mapOrderStatusToPedidoStatus(newStatus);
  const payload: Partial<PedidoRow> = {
    status: pedidoStatus,
    ...(newStatus === OrderStatus.COMPLETED ? { date_completed: new Date().toISOString() } : {}),
  };

  const response = await fetch(
    `${config.baseUrl}/rest/v1/Pedidos?id=eq.${encodeURIComponent(orderId)}`,
    {
      method: 'PATCH',
      headers: getSupabaseHeaders(config.key, {
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      }),
      body: JSON.stringify(payload),
    }
  );

  if (!response.ok) {
    throw new Error(`Error al actualizar pedido (${response.status})`);
  }

  return true;
}
