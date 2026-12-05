import { Order, OrderStatus, PedidoRow } from '../types';
import { getSupabaseConfig, getSupabaseHeaders } from './supabaseClientConfig';

const SHOP_DIRECTORY: Record<string, { address: string }> = {
  'Almacén Central': {
    address: 'Almacén Central, Calle 23 #456, Vedado, La Habana',
  },
  'Tienda Electro': {
    address: 'Tienda Electro, Obispo #302, La Habana Vieja',
  },
  'Mercado 3ra y 70': {
    address: 'Mercado 3ra y 70, Miramar, Playa',
  },
  'Restaurante El Vedado': {
    address: 'Calle 17 #214 e/ J y K, Vedado, La Habana',
  },
};

export function mapPedidoStatusToOrderStatus(status: string | null | undefined): OrderStatus {
  const normalized = (status || '').toLowerCase().trim().replace(/^wc-/, '');
  switch (normalized) {
    case 'accepted':
    case 'aceptado':
      return OrderStatus.ACCEPTED;
    case 'pending_pickup':
    case 'pending-pickup':
    case 'pendiente_recoger':
    case 'pendiente-recoger':
      return OrderStatus.PENDING_PICKUP;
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
    case OrderStatus.PENDING_PICKUP:
      return 'pending-pickup';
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

export function isPosOrderStatus(status?: string | null): boolean {
  if (!status) return false;
  const normalized = status
    .toLowerCase()
    .trim()
    .replace(/^wc-/, '')
    .replace(/[_\s]+/g, '-');
  return normalized === 'pos-open';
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
  const shopName =
    row.line_item_shop_name || row.shipping_company || row.billing_company || 'Comercio Merqba';
  const shopInfo = SHOP_DIRECTORY[shopName];

  const pickupAddress =
    shopInfo?.address ||
    [shopName, row.billing_city, row.billing_state].filter((p) => Boolean(p && p.trim())).join(', ');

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
  const createdAt =
    parsedDate && !isNaN(parsedDate.getTime())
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
    deliveryAddress: buildDeliveryAddress(row),
    deliveryNotes: row.customer_note || undefined,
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
    shipmentMethod: express ? 'envío express' : 'standard',
    rawPedido: row,
  };
}

export function mapPedidosToOrders(rows: PedidoRow[]): Order[] {
  return rows
    .filter(
      (row) =>
        !isPosOrderStatus(row.status) &&
        !isLocalPickupShippingMethod(row['Tipo de envío'] || row.line_item_method_title)
    )
    .map(mapPedidoRowToOrder);
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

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

export async function updatePedidoStatusInSupabase(
  orderId: string,
  newStatus: OrderStatus,
  accessToken?: string
): Promise<boolean> {
  const config = getSupabaseConfig();
  if (!config) return false;

  const pedidoStatus = mapOrderStatusToPedidoStatus(newStatus);
  const payload: Partial<PedidoRow> = {
    status: pedidoStatus,
    ...(newStatus === OrderStatus.COMPLETED ? { date_completed: new Date().toISOString() } : {}),
  };

  const headers: Record<string, string> = {
    apikey: config.key,
    'Content-Type': 'application/json',
    Prefer: 'return=minimal',
  };
  if (accessToken && accessToken.split('.').length === 3) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else if (config.key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${config.key}`;
  }

  const response = await fetch(
    `${config.baseUrl}/rest/v1/Pedidos?id=eq.${encodeURIComponent(orderId)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify(payload),
    }
  );

  if (!response.ok) {
    throw new Error(`Error al actualizar pedido (${response.status})`);
  }

  return true;
}
