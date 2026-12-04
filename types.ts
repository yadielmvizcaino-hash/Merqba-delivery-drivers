export enum OrderStatus {
  PENDING = 'pending',       // Available for pickup
  ACCEPTED = 'accepted',     // Driver accepted
  IN_TRANSIT = 'in_transit', // Driver has package, going to customer
  DELIVERED = 'delivered',   // Dropped off (waiting admin completion)
  COMPLETED = 'completed',   // Admin/System verified (funds released)
  CANCELLED = 'cancelled',
}

/**
 * Exact representation of table `public."Pedidos"`
 */
export interface PedidoRow {
  id: number;
  status: string | null;
  currency: string | null;
  date_created: string | null;
  discount_total: number | null;
  shipping_total: number | null;
  total: number | null;
  total_tax: number | null;
  customer_id: number | null;
  billing_first_name: string | null;
  billing_last_name: string | null;
  billing_company: string | null;
  billing_address_1: string | null;
  billing_address_2: string | null;
  billing_city: string | null;
  billing_state: string | null;
  billing_country: string | null;
  billing_email: string | null;
  billing_phone: string | null;
  shipping_first_name: string | null;
  shipping_last_name: string | null;
  shipping_company: string | null;
  shipping_address_1: string | null;
  shipping_address_2: string | null;
  shipping_city: string | null;
  shipping_state: string | null;
  shipping_country: string | null;
  shipping_phone: string | null;
  payment_method_title: string | null;
  customer_ip_address: string | null;
  customer_note: string | null;
  date_completed: string | null;
  date_paid: string | null;
  line_item_product_name: string | null;
  line_item_product_id: number | null;
  line_item_variation_id: number | null;
  line_item_quantity: number | null;
  line_item_total: number | null;
  line_item_total_tax: number | null;
  line_item_dokan_commission_rate: number | null;
  line_item_image_url: string | null;
  line_item_method_title: string | null;
  line_item_total_item: number | null;
  line_item_shop_name: string | null;
  'Tipo de envío'?: string | null;
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface OrderItem {
  id: string;
  productId?: number | null;
  variationId?: number | null;
  name: string;
  quantity: number;
  price: number;
  tax?: number;
  image?: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  avatar?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  currency: string;
  earnings: number;
  orderTotal: number;
  discountTotal?: number;
  totalTax?: number;
  paymentMethod?: string;
  shippingMethodTitle?: string;
  dokanCommissionRate?: number;
  pickupAddress: string;
  storeName?: string;
  pickupCoords: Coordinates;
  deliveryAddress: string;
  deliveryCoords: Coordinates;
  deliveryNotes?: string;
  pickupNotes?: string;
  distance: string;
  customer: Customer;
  items: OrderItem[];
  createdAt: string;
  datePaid?: string | null;
  dateCompleted?: string | null;
  weight?: string;
  zone?: string;
  pickupMunicipality?: string;
  deliveryMunicipality?: string;
  shipmentMethod?: 'standard' | 'envío express';
  rawPedido?: PedidoRow;
}

export interface BusinessAffiliation {
  businessName: string;
  businessEmail: string;
  businessId: string;
  status: 'pending' | 'active' | 'none';
}

export interface DriverProfile {
  id: string;
  name: string;
  email: string;
  phone: string;
  avatar: string;
  rating: number;
  totalRatings: number;
  totalDeliveries: number;
  successRate: number;
  averageTime: string;
  balance: number;
  totalEarned: number;
  cardNumber?: string;
  operatingZones?: {
    pickupMunicipalities: string[];
    deliveryMunicipalities: string[];
  };
  businessAffiliation?: BusinessAffiliation;
}

export interface Transaction {
  id: string;
  type: 'earning' | 'withdrawal';
  amount: number;
  status: 'pending' | 'completed';
  date: string;
  orderId?: string;
}