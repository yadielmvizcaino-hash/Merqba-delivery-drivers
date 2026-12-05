import React, { useState, useMemo, useEffect } from 'react';
import { HashRouter as Router, Routes, Route, useLocation, useNavigate, Navigate } from 'react-router-dom';
import { BottomNav } from './components/BottomNav';
import { Sidebar } from './components/Sidebar';
import { OrderCard } from './components/OrderCard';
import { ActiveOrderCard } from './components/ActiveOrderCard';
import { MOCK_DRIVER, MOCK_ORDERS, MOCK_TRANSACTIONS } from './services/mockData';
import { fetchPedidosFromSupabase, isSupabaseConfigured, updatePedidoStatusInSupabase } from './services/pedidosMapper';
import {
  loginWithSupabase,
  logoutFromSupabase,
  registerWithSupabase,
  restoreSessionFromCookies,
  updateSupabaseDriverMetadata,
} from './services/supabaseAuth';
import { updateWooCommerceOrderStatus } from './services/woocommerceClient';
import { AuthSession, DriverProfile, Order, OrderStatus, Transaction } from './types';
import {
  Filter,
  RefreshCw,
  Star,
  LogOut,
  ChevronRight,
  Trash2,
  DollarSign,
  ArrowUpRight,
  TrendingUp,
  TrendingDown,
  Wallet,
  Clock,
  Box,
  Package,
  X,
  Search,
  Menu,
  Eye,
  EyeOff,
  Mail,
  Lock,
  Smartphone,
  User,
  RotateCcw,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Bike,
  Building2,
  CreditCard,
  AlertCircle,
  AtSign,
  Truck,
} from 'lucide-react';

// --- State Management Hook ---
const useAppStore = () => {
  const supabaseEnabled = isSupabaseConfigured();
  const [authChecking, setAuthChecking] = useState(true);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [driver, setDriver] = useState<DriverProfile>(MOCK_DRIVER);
  const [orders, setOrders] = useState<Order[]>(() => (supabaseEnabled ? [] : MOCK_ORDERS));
  const [transactions, setTransactions] = useState<Transaction[]>(MOCK_TRANSACTIONS);
  const [loading, setLoading] = useState(supabaseEnabled);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'info' | 'error' } | null>(null);
  const [handledOrderIds, setHandledOrderIds] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    restoreSessionFromCookies()
      .then((restored) => {
        if (active && restored) {
          setSession(restored.session);
          setDriver((prev) => ({
            ...prev,
            ...restored.profilePatch,
          }));
        }
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!session?.userId) {
      setHandledOrderIds([]);
      return;
    }
    try {
      const saved = localStorage.getItem(`merqba_history_orders_${session.userId}`);
      const parsed = saved ? JSON.parse(saved) : [];
      setHandledOrderIds(Array.isArray(parsed) ? parsed.map(String) : []);
    } catch {
      setHandledOrderIds([]);
    }
  }, [session?.userId]);

  const markOrderHandled = (orderId: string) => {
    setHandledOrderIds((prev) => {
      if (prev.includes(orderId)) return prev;
      const next = [...prev, orderId];
      if (session?.userId) {
        try {
          localStorage.setItem(`merqba_history_orders_${session.userId}`, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
      }
      return next;
    });
  };

  const unmarkOrderHandled = (orderId: string) => {
    setHandledOrderIds((prev) => {
      if (!prev.includes(orderId)) return prev;
      const next = prev.filter((id) => id !== orderId);
      if (session?.userId) {
        try {
          localStorage.setItem(`merqba_history_orders_${session.userId}`, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
      }
      return next;
    });
  };

  const showToast = (message: string, type: 'success' | 'info' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 3200);
  };

  // Derive active, available, and history orders (history scoped strictly to current driver/vendor)
  const activeOrders = orders.filter((o) =>
    [OrderStatus.ACCEPTED, OrderStatus.IN_TRANSIT].includes(o.status)
  );

  const availableOrders = orders.filter((o) => o.status === OrderStatus.PENDING);

  const historyOrders = useMemo(() => {
    const allowedVendors = new Set(
      (driver.affiliatedBusinesses || [])
        .filter((b) => b.status === 'active')
        .map((b) => b.name.trim().toLowerCase())
    );

    return orders.filter((o) => {
      if (![OrderStatus.DELIVERED, OrderStatus.COMPLETED, OrderStatus.CANCELLED].includes(o.status)) {
        return false;
      }
      if (!handledOrderIds.includes(o.id)) {
        return false;
      }
      if (allowedVendors.size > 0 && o.storeName) {
        return allowedVendors.has(o.storeName.trim().toLowerCase());
      }
      return true;
    });
  }, [orders, handledOrderIds, driver.affiliatedBusinesses]);

  useEffect(() => {
    if (!session) {
      setOrders(supabaseEnabled ? [] : MOCK_ORDERS);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(supabaseEnabled);
    const syncPedidos = (isInitial = false) => {
      fetchPedidosFromSupabase()
        .then((liveOrders) => {
          if (active && liveOrders !== null) {
            setOrders(liveOrders);
          }
        })
        .catch(() => {
          if (active && isInitial) {
            showToast('No se pudieron cargar los pedidos desde Supabase.', 'error');
          }
        })
        .finally(() => {
          if (active && isInitial) {
            setLoading(false);
          }
        });
    };

    syncPedidos(true);
    const interval = supabaseEnabled ? setInterval(() => syncPedidos(false), 30000) : null;

    return () => {
      active = false;
      if (interval) clearInterval(interval);
    };
  }, [supabaseEnabled, session?.userId]);

  const refreshOrders = async () => {
    setLoading(true);
    try {
      const liveOrders = await fetchPedidosFromSupabase();
      if (liveOrders !== null) {
        setOrders(liveOrders);
      }
      showToast('Lista de pedidos actualizada.', 'info');
    } catch {
      showToast('No se pudo leer la tabla Pedidos en Supabase (revisa URL, clave o políticas RLS).', 'error');
    } finally {
      setLoading(false);
    }
  };

  const syncOrderBackend = (orderId: string, newStatus: OrderStatus) => {
    updatePedidoStatusInSupabase(orderId, newStatus, session?.accessToken).catch(() => {
      showToast('Cambio guardado localmente; no se pudo actualizar en Supabase (revisa RLS).', 'error');
    });

    updateWooCommerceOrderStatus(orderId, newStatus, session?.accessToken).then((wooRes) => {
      if (wooRes.configured && !wooRes.synced && wooRes.error) {
        showToast(`Aviso WooCommerce: ${wooRes.error}`, 'error');
      }
    });
  };

  const acceptOrder = (orderId: string) => {
    const target = orders.find((o) => o.id === orderId);
    markOrderHandled(orderId);
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status: OrderStatus.ACCEPTED } : o))
    );
    syncOrderBackend(orderId, OrderStatus.ACCEPTED);
    if (target) {
      showToast(`Pedido ${target.orderNumber} aceptado.`);
    }
  };

  const cancelOrder = (orderId: string) => {
    const target = orders.find((o) => o.id === orderId);
    unmarkOrderHandled(orderId);
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status: OrderStatus.PENDING } : o))
    );
    syncOrderBackend(orderId, OrderStatus.PENDING);
    if (target) {
      showToast(`Pedido ${target.orderNumber} liberado y devuelto a disponibles.`, 'info');
    }
  };

  const updateOrderStatus = (orderId: string, newStatus: OrderStatus) => {
    markOrderHandled(orderId);
    syncOrderBackend(orderId, newStatus);
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id === orderId) {
          if (newStatus === OrderStatus.COMPLETED && o.status !== OrderStatus.COMPLETED) {
            const newTx: Transaction = {
              id: `t-${Date.now()}`,
              type: 'earning',
              amount: o.earnings,
              status: 'completed',
              date: new Date().toISOString(),
              orderId: o.orderNumber,
            };
            setTransactions((curr) => [newTx, ...curr]);
            setDriver((d) => ({
              ...d,
              balance: d.balance + o.earnings,
              totalEarned: d.totalEarned + o.earnings,
              totalDeliveries: d.totalDeliveries + 1,
            }));
            showToast(`+${o.earnings.toFixed(2)} ${o.currency || 'USD'} acreditados por pedido ${o.orderNumber}.`);
          } else if (newStatus === OrderStatus.DELIVERED) {
            showToast(`Pedido ${o.orderNumber} entregado y movido al historial.`);
          } else if (newStatus === OrderStatus.IN_TRANSIT) {
            showToast(`Pedido ${o.orderNumber} en camino.`);
          }
          return { ...o, status: newStatus };
        }
        return o;
      })
    );
  };

  const requestWithdrawal = () => {
    if (driver.balance < 10) return;

    const amount = driver.balance;
    const newTx: Transaction = {
      id: `wd-${Date.now()}`,
      type: 'withdrawal',
      amount,
      status: 'pending',
      date: new Date().toISOString(),
    };

    setTransactions((curr) => [newTx, ...curr]);
    setDriver((d) => ({ ...d, balance: 0 }));
    showToast(`Solicitud de retiro por $${amount.toFixed(2)} enviada.`);
  };

  const handleAuthSuccess = (nextSession: AuthSession, profilePatch: Partial<DriverProfile>) => {
    setSession(nextSession);
    setDriver((prev) => ({
      ...prev,
      ...profilePatch,
    }));
  };

  const logout = () => {
    logoutFromSupabase(session?.accessToken);
    setSession(null);
    setDriver(MOCK_DRIVER);
    setOrders(supabaseEnabled ? [] : MOCK_ORDERS);
  };

  return {
    authChecking,
    session,
    driver,
    orders,
    activeOrders,
    availableOrders,
    historyOrders,
    transactions,
    loading,
    toast,
    showToast,
    clearToast: () => setToast(null),
    refreshOrders,
    acceptOrder,
    cancelOrder,
    updateOrderStatus,
    requestWithdrawal,
    handleAuthSuccess,
    logout,
    setDriver,
    updateDriver: (data: Partial<DriverProfile>) => {
      setDriver((prev) => ({ ...prev, ...data }));
      if (session?.accessToken && (data.name !== undefined || data.phone !== undefined)) {
        updateSupabaseDriverMetadata(session.accessToken, {
          fullName: data.name,
          phone: data.phone,
        }).catch(() => {});
      }
    },
  };
};

// --- Shared UI Primitives ---

const PageShell = ({ children }: { children: React.ReactNode }) => (
  <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 pb-24 md:pb-10">
    {children}
  </div>
);

const PageHeader = ({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) => (
  <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
    <div>
      <h1 className="text-2xl sm:text-3xl font-bold text-textMain tracking-tight">{title}</h1>
      {subtitle && <p className="text-sm text-textMuted mt-1">{subtitle}</p>}
    </div>
    {actions && <div className="flex items-center gap-3 shrink-0">{actions}</div>}
  </header>
);

const DriverAvatar = ({ src, name, sizeClass = 'w-10 h-10' }: { src?: string; name: string; sizeClass?: string }) => {
  const [imgError, setImgError] = useState(false);
  const initials = name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      className={`${sizeClass} rounded-full bg-surfaceElevated border border-surfaceHighlight overflow-hidden flex items-center justify-center shrink-0`}
    >
      {src && !imgError ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span className="text-xs font-bold text-primary">{initials}</span>
      )}
    </div>
  );
};

const ConfirmModal = ({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirmar',
  confirmVariant = 'primary',
  onConfirm,
  onCancel,
}: {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  confirmVariant?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="bg-surface border border-surfaceHighlight w-full max-w-md rounded-2xl p-6 shadow-2xl">
        <h2 className="text-lg font-bold text-textMain mb-2">{title}</h2>
        <p className="text-sm text-textMuted leading-relaxed mb-6">{message}</p>
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[42px] px-5 py-2 rounded-xl text-sm font-medium text-textMuted hover:text-textMain hover:bg-surfaceElevated transition-colors"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`min-h-[42px] px-5 py-2 rounded-xl text-sm font-semibold text-white transition-colors ${
              confirmVariant === 'danger'
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-primary hover:bg-primaryHover'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

const TakenOrdersTotalCard = ({
  activeOrders,
  onClick,
}: {
  activeOrders: Order[];
  onClick?: () => void;
}) => {
  const takenCount = activeOrders.length;
  const totalOrdersAmount = activeOrders.reduce((sum, o) => sum + (Number(o.orderTotal) || 0), 0);
  const totalEarnings = activeOrders.reduce((sum, o) => sum + (Number(o.earnings) || 0), 0);
  const currency = activeOrders[0]?.currency || 'USD';

  const content = (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 w-full">
      <div className="flex items-center gap-3.5 min-w-0">
        <div className="w-12 h-12 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0">
          <Wallet size={22} />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-medium text-textMuted">Total en pedidos tomados</span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-surfaceElevated border border-surfaceHighlight text-textMain tabular-nums">
              {takenCount} {takenCount === 1 ? 'pedido' : 'pedidos'}
            </span>
          </div>
          <p className="text-2xl sm:text-3xl font-bold tabular-nums text-textMain mt-0.5">
            ${totalOrdersAmount.toFixed(2)}{' '}
            <span className="text-xs font-medium text-textMuted">{currency}</span>
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between sm:justify-end gap-4 pt-3 sm:pt-0 border-t sm:border-t-0 border-surfaceHighlight/80">
        <div className="sm:text-right">
          <p className="text-xs text-textMuted">Ganancia en envíos</p>
          <p className="text-lg font-bold tabular-nums text-success">
            +${totalEarnings.toFixed(2)}{' '}
            <span className="text-xs font-medium text-textMuted">{currency}</span>
          </p>
        </div>
        {onClick && <ChevronRight size={18} className="text-textMuted shrink-0" />}
      </div>
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left bg-surface hover:bg-surfaceElevated/70 border border-surfaceHighlight hover:border-primary/40 rounded-2xl p-5 mb-6 transition-colors duration-150"
      >
        {content}
      </button>
    );
  }

  return (
    <section className="w-full bg-surface border border-surfaceHighlight rounded-2xl p-5 mb-6">
      {content}
    </section>
  );
};

// --- Pages ---

// 1. Dashboard (Available Orders)
const Dashboard = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const navigate = useNavigate();
  const [showFilters, setShowFilters] = useState(false);
  const [pendingAcceptOrder, setPendingAcceptOrder] = useState<Order | null>(null);

  // Advanced Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [minEarnings, setMinEarnings] = useState('');
  const [maxEarnings, setMaxEarnings] = useState('');
  const [shippingFilter, setShippingFilter] = useState<'all' | 'standard' | 'express'>('all');

  const clearFilters = () => {
    setSearchQuery('');
    setMinEarnings('');
    setMaxEarnings('');
    setShippingFilter('all');
  };

  const filteredOrders = useMemo(() => {
    return store.availableOrders.filter((order) => {
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchesText =
          order.orderNumber.toLowerCase().includes(q) ||
          order.pickupAddress.toLowerCase().includes(q) ||
          order.deliveryAddress.toLowerCase().includes(q) ||
          order.customer.name.toLowerCase().includes(q) ||
          (order.storeName && order.storeName.toLowerCase().includes(q)) ||
          (order.paymentMethod && order.paymentMethod.toLowerCase().includes(q)) ||
          (order.shippingMethodTitle && order.shippingMethodTitle.toLowerCase().includes(q)) ||
          order.items.some((item) => item.name.toLowerCase().includes(q));

        if (!matchesText) return false;
      }

      if (minEarnings && order.earnings < parseFloat(minEarnings)) return false;
      if (maxEarnings && order.earnings > parseFloat(maxEarnings)) return false;

      if (shippingFilter === 'express' && order.shipmentMethod !== 'envío express') return false;
      if (shippingFilter === 'standard' && order.shipmentMethod === 'envío express') return false;

      return true;
    });
  }, [
    store.availableOrders,
    searchQuery,
    minEarnings,
    maxEarnings,
    shippingFilter,
  ]);

  const hasActiveFilters = Boolean(
    searchQuery || minEarnings || maxEarnings || shippingFilter !== 'all'
  );

  return (
    <PageShell>
      {/* Taken Orders Money Total Card */}
      <TakenOrdersTotalCard activeOrders={store.activeOrders} onClick={() => navigate('/my-orders')} />

      {/* Search & Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div className="relative flex-1 max-w-lg">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
          <input
            type="text"
            placeholder="Buscar por orden, comercio, producto, pago o cliente..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-h-[44px] bg-surface border border-surfaceHighlight rounded-xl pl-10 pr-4 py-2.5 text-sm text-textMain placeholder:text-textMuted/70 focus:outline-none focus:border-primary transition-colors"
          />
        </div>

        <div className="flex items-center justify-between md:justify-end gap-3">
          <span className="text-sm font-medium text-textMuted font-mono tabular-nums whitespace-nowrap">
            {filteredOrders.length} disponibles
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowFilters(!showFilters)}
              className={`min-h-[44px] px-4 rounded-xl transition-colors flex items-center gap-2 text-sm font-medium whitespace-nowrap ${
                showFilters || hasActiveFilters
                  ? 'bg-primary text-white'
                  : 'bg-surface border border-surfaceHighlight text-textMuted hover:text-textMain hover:bg-surfaceElevated'
              }`}
            >
              <Filter size={16} />
              <span>Filtros</span>
            </button>
            <button
              type="button"
              onClick={store.refreshOrders}
              aria-label="Actualizar pedidos"
              className="min-h-[44px] min-w-[44px] bg-surface border border-surfaceHighlight rounded-xl text-textMuted hover:text-textMain hover:bg-surfaceElevated transition-colors flex items-center justify-center"
            >
              <RefreshCw size={16} className={store.loading ? 'animate-spin text-primary' : ''} />
            </button>
          </div>
        </div>
      </div>

      {/* Filter Panel */}
      {showFilters && (
        <div className="mb-6 bg-surface border border-surfaceHighlight rounded-2xl p-5">
          <div className="flex justify-between items-center mb-5 pb-3 border-b border-surfaceHighlight">
            <h3 className="text-sm font-semibold text-textMain flex items-center gap-2">
              <Filter size={16} className="text-primary" />
              <span>Filtros avanzados</span>
            </h3>
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs font-semibold text-primary hover:underline"
            >
              Limpiar todo
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="text-xs text-textMuted mb-2 block font-medium">Rango de ganancia</label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-textMuted text-xs font-mono">$</span>
                  <input
                    type="number"
                    placeholder="Mín"
                    value={minEarnings}
                    onChange={(e) => setMinEarnings(e.target.value)}
                    className="w-full min-h-[40px] bg-surfaceElevated border border-surfaceHighlight rounded-xl py-2 pl-7 pr-3 text-sm font-mono tabular-nums text-textMain focus:border-primary focus:outline-none"
                  />
                </div>
                <span className="text-textMuted">-</span>
                <div className="relative flex-1">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-textMuted text-xs font-mono">$</span>
                  <input
                    type="number"
                    placeholder="Máx"
                    value={maxEarnings}
                    onChange={(e) => setMaxEarnings(e.target.value)}
                    className="w-full min-h-[40px] bg-surfaceElevated border border-surfaceHighlight rounded-xl py-2 pl-7 pr-3 text-sm font-mono tabular-nums text-textMain focus:border-primary focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs text-textMuted mb-2 block font-medium">Tipo de envío</label>
              <div className="flex items-center gap-2">
                {[
                  { id: 'all' as const, label: 'Todos' },
                  { id: 'standard' as const, label: 'Estándar' },
                  { id: 'express' as const, label: 'VIP Express' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setShippingFilter(opt.id)}
                    className={`flex-1 min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap ${
                      shippingFilter === opt.id
                        ? 'bg-primary/15 border-primary text-primary'
                        : 'bg-surfaceElevated border-surfaceHighlight text-textMuted hover:text-textMain'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Order Grid */}
      {store.loading && store.orders.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-64 rounded-2xl border border-surfaceHighlight bg-surface p-5 animate-pulse flex flex-col justify-between"
            >
              <div className="space-y-3">
                <div className="h-7 w-28 bg-surfaceElevated rounded-lg" />
                <div className="h-4 w-44 bg-surfaceElevated rounded-lg" />
              </div>
              <div className="space-y-2">
                <div className="h-4 w-full bg-surfaceElevated rounded-lg" />
                <div className="h-4 w-3/4 bg-surfaceElevated rounded-lg" />
              </div>
              <div className="h-4 w-1/2 bg-surfaceElevated rounded-lg" />
            </div>
          ))}
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="text-center py-16 px-4 bg-surface/60 rounded-2xl border border-dashed border-surfaceHighlight">
          <div className="w-12 h-12 rounded-2xl bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center mx-auto mb-4 text-textMuted">
            <Package size={24} />
          </div>
          <p className="text-base font-semibold text-textMain mb-1">No hay pedidos disponibles</p>
          <p className="text-sm text-textMuted mb-5">
            {hasActiveFilters
              ? 'Ningún pedido coincide con tus filtros actuales.'
              : 'No hay solicitudes pendientes disponibles en este momento.'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="min-h-[42px] px-5 py-2 bg-primary hover:bg-primaryHover text-white text-sm font-semibold rounded-xl transition-colors"
            >
              Limpiar filtros
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredOrders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              onAction={() => setPendingAcceptOrder(order)}
              actionLabel="Aceptar pedido"
            />
          ))}
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(pendingAcceptOrder)}
        title={`Aceptar pedido ${pendingAcceptOrder?.orderNumber || ''}`}
        message={`Recogerás en ${pendingAcceptOrder?.pickupAddress} y entregarás en ${pendingAcceptOrder?.deliveryAddress} por una ganancia de ${pendingAcceptOrder ? `${pendingAcceptOrder.earnings.toFixed(2)} ${pendingAcceptOrder.currency || 'USD'}` : ''}.`}
        confirmLabel="Confirmar y aceptar"
        onConfirm={() => {
          if (pendingAcceptOrder) {
            store.acceptOrder(pendingAcceptOrder.id);
            setPendingAcceptOrder(null);
          }
        }}
        onCancel={() => setPendingAcceptOrder(null)}
      />
    </PageShell>
  );
};

// 2. My Orders (Active)
const MyOrders = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const navigate = useNavigate();

  const handleNextStatus = (order: Order) => {
    let nextStatus: OrderStatus | null = null;
    if (order.status === OrderStatus.ACCEPTED) nextStatus = OrderStatus.IN_TRANSIT;
    else if (order.status === OrderStatus.IN_TRANSIT) nextStatus = OrderStatus.DELIVERED;

    if (nextStatus) {
      store.updateOrderStatus(order.id, nextStatus);
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="Mis Pedidos Activos"
        subtitle={`${store.activeOrders.length} ${
          store.activeOrders.length === 1 ? 'entrega en curso' : 'entregas en curso'
        }`}
      />

      <TakenOrdersTotalCard activeOrders={store.activeOrders} />

      {store.activeOrders.length > 0 && (
        <div className="mb-6 bg-surface border border-surfaceHighlight rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0">
              <Truck size={20} />
            </div>
            <div>
              <p className="text-sm font-bold text-textMain">Tienes {store.activeOrders.length} {store.activeOrders.length === 1 ? 'pedido activo' : 'pedidos activos'}</p>
              <p className="text-xs text-textMuted">Pulsa para avanzar al siguiente estado de la entrega</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleNextStatus(store.activeOrders[0])}
            className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 bg-primary hover:bg-primaryHover text-white font-semibold text-sm rounded-xl transition-colors flex items-center justify-center gap-2 whitespace-nowrap shadow-lg shadow-primary/20"
          >
            <Truck size={18} />
            <span>
              {store.activeOrders[0].status === OrderStatus.ACCEPTED ? 'Comenzar viaje (En camino)' : 'Finalizar entrega'}
            </span>
          </button>
        </div>
      )}

      {store.activeOrders.length === 0 ? (
        <div className="text-center py-16 px-4 bg-surface/60 rounded-2xl border border-dashed border-surfaceHighlight">
          <div className="w-12 h-12 rounded-2xl bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center mx-auto mb-4 text-textMuted">
            <Package size={24} />
          </div>
          <p className="text-base font-semibold text-textMain mb-1">No tienes entregas activas</p>
          <p className="text-sm text-textMuted mb-6">
            Acepta un pedido desde la pantalla principal para iniciar tu recorrido.
          </p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="min-h-[44px] px-6 py-2.5 bg-primary hover:bg-primaryHover text-white text-sm font-semibold rounded-xl transition-colors"
          >
            Explorar pedidos disponibles
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {store.activeOrders.map((order) => (
            <ActiveOrderCard
              key={order.id}
              order={order}
              onAction={(_, action) => {
                if (action === 'next_status') handleNextStatus(order);
                if (action === 'cancel') store.cancelOrder(order.id);
              }}
            />
          ))}
        </div>
      )}
    </PageShell>
  );
};

// 3. History
const History = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [vendorFilter, setVendorFilter] = useState<string>('all');

  const vendors = useMemo(() => {
    const names = new Set<string>();
    store.historyOrders.forEach((o) => {
      if (o.storeName) names.add(o.storeName);
    });
    return Array.from(names);
  }, [store.historyOrders]);

  const filteredHistory = useMemo(() => {
    return store.historyOrders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (vendorFilter !== 'all' && o.storeName !== vendorFilter) return false;
      return true;
    });
  }, [store.historyOrders, statusFilter, vendorFilter]);

  const filterOptions: { id: 'all' | OrderStatus; label: string }[] = [
    { id: 'all', label: 'Todos' },
    { id: OrderStatus.DELIVERED, label: 'Entregados' },
    { id: OrderStatus.COMPLETED, label: 'Completados' },
    { id: OrderStatus.CANCELLED, label: 'Cancelados' },
  ];

  return (
    <PageShell>
      <PageHeader
        title="Historial de Entregas"
        subtitle={
          store.driver.username
            ? `Pedidos completados y gestionados por @${store.driver.username}`
            : 'Registro exclusivo de tus pedidos entregados, completados y cancelados'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {vendors.length > 1 && (
              <select
                value={vendorFilter}
                onChange={(e) => setVendorFilter(e.target.value)}
                aria-label="Filtrar por comercio"
                className="min-h-[44px] bg-surface border border-surfaceHighlight rounded-xl px-3 py-2 text-xs font-medium text-textMain focus:outline-none focus:border-primary"
              >
                <option value="all">Todos tus comercios</option>
                {vendors.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            )}
            <div className="flex items-center gap-1 p-1 bg-surface border border-surfaceHighlight rounded-xl overflow-x-auto">
              {filterOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    statusFilter === opt.id
                      ? 'bg-primary text-white'
                      : 'text-textMuted hover:text-textMain'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        }
      />

      {filteredHistory.length === 0 ? (
        <div className="text-center py-16 px-4 bg-surface/60 rounded-2xl border border-dashed border-surfaceHighlight">
          <div className="w-12 h-12 rounded-2xl bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center mx-auto mb-4 text-textMuted">
            <Clock size={24} />
          </div>
          <p className="text-base font-semibold text-textMain mb-1">Sin registros en tu historial</p>
          <p className="text-sm text-textMuted mb-6">
            Aquí se guardarán únicamente los pedidos que tomes y finalices con tu cuenta.
          </p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="min-h-[44px] px-6 py-2.5 bg-primary hover:bg-primaryHover text-white text-sm font-semibold rounded-xl transition-colors"
          >
            Ver pedidos disponibles
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredHistory.map((order) => (
            <div key={order.id} className="flex flex-col gap-2">
              <OrderCard order={order} onAction={() => {}} variant="compact" />
              {order.status === OrderStatus.DELIVERED && (
                <button
                  type="button"
                  onClick={() => store.updateOrderStatus(order.id, OrderStatus.COMPLETED)}
                  className="min-h-[40px] w-full bg-surfaceElevated hover:bg-success/15 border border-surfaceHighlight hover:border-success/40 text-success text-xs font-semibold rounded-xl transition-colors"
                >
                  Confirmar recepción del cliente (Liberar pago)
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
};

// 4. Earnings (Wallet)
const Earnings = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const [txFilter, setTxFilter] = useState<'all' | 'earning' | 'withdrawal'>('all');

  const pending = store.transactions
    .filter((t) => t.status === 'pending')
    .reduce((acc, t) => acc + t.amount, 0);
  const withdrawn = store.transactions
    .filter((t) => t.type === 'withdrawal' && t.status === 'completed')
    .reduce((acc, t) => acc + t.amount, 0);

  const filteredTx = useMemo(() => {
    if (txFilter === 'all') return store.transactions;
    return store.transactions.filter((t) => t.type === txFilter);
  }, [store.transactions, txFilter]);

  return (
    <PageShell>
      <PageHeader
        title="Pagos y Ganancias"
        subtitle="Control de ingresos, balance disponible y retiros a tu tarjeta"
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mb-8">
        {/* Main Balance Card */}
        <div className="lg:col-span-5 bg-surface border border-surfaceHighlight rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex justify-between items-start mb-4">
              <div>
                <p className="text-xs font-medium text-textMuted mb-1">Balance disponible</p>
                <h2 className="text-4xl font-bold font-mono tabular-nums text-textMain">
                  ${store.driver.balance.toFixed(2)}
                </h2>
                <span className="text-xs text-success font-medium mt-1 inline-block">
                  Disponible para retiro en USD
                </span>
              </div>
              <div className="w-11 h-11 bg-success/15 border border-success/30 rounded-xl flex items-center justify-center text-success">
                <Wallet size={20} />
              </div>
            </div>

            {store.driver.cardNumber && (
              <p className="text-xs text-textMuted font-mono tabular-nums mb-6">
                Tarjeta destino: ···· {store.driver.cardNumber.slice(-4)}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={store.requestWithdrawal}
            disabled={store.driver.balance < 10}
            className="w-full min-h-[46px] bg-primary hover:bg-primaryHover disabled:bg-surfaceElevated disabled:text-textMuted text-white font-semibold text-sm rounded-xl transition-colors flex items-center justify-center gap-2 disabled:cursor-not-allowed"
          >
            <span>{store.driver.balance < 10 ? 'Mínimo para retirar: $10.00' : 'Solicitar retiro'}</span>
            <ArrowUpRight size={18} />
          </button>
        </div>

        {/* Stats Grid */}
        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-surface p-5 rounded-2xl border border-surfaceHighlight flex flex-col justify-between">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs font-medium text-textMuted">Ganado total</span>
              <div className="w-9 h-9 rounded-xl bg-success/15 text-success flex items-center justify-center">
                <TrendingUp size={18} />
              </div>
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums text-textMain">
              ${store.driver.totalEarned.toFixed(2)}
            </p>
          </div>

          <div className="bg-surface p-5 rounded-2xl border border-surfaceHighlight flex flex-col justify-between">
            <div className="flex items-center justify-between mb-4">
              <span className="text-xs font-medium text-textMuted">Total retirado</span>
              <div className="w-9 h-9 rounded-xl bg-primary/15 text-primary flex items-center justify-center">
                <TrendingDown size={18} />
              </div>
            </div>
            <p className="text-2xl font-bold font-mono tabular-nums text-textMain">
              ${withdrawn.toFixed(2)}
            </p>
          </div>

          <div className="sm:col-span-2 bg-surface p-5 rounded-2xl border border-surfaceHighlight flex items-center justify-between">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
                <Clock size={18} />
              </div>
              <div>
                <p className="text-xs font-medium text-textMuted">Pendiente de aprobación</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-textMain">
                  ${pending.toFixed(2)}
                </p>
              </div>
            </div>
            <span className="text-xs text-textMuted">Retiros en proceso</span>
          </div>
        </div>
      </div>

      {/* History List */}
      <div className="bg-surface rounded-2xl border border-surfaceHighlight overflow-hidden">
        <div className="p-5 border-b border-surfaceHighlight flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-textMain">Historial de movimientos</h3>
          <div className="flex items-center gap-1 p-1 bg-surfaceElevated border border-surfaceHighlight rounded-xl self-start sm:self-auto">
            {[
              { id: 'all' as const, label: 'Todos' },
              { id: 'earning' as const, label: 'Ingresos' },
              { id: 'withdrawal' as const, label: 'Retiros' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTxFilter(tab.id)}
                className={`min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  txFilter === tab.id ? 'bg-primary text-white' : 'text-textMuted hover:text-textMain'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-surfaceHighlight">
          {filteredTx.length === 0 ? (
            <div className="p-10 text-center text-textMuted text-sm">
              No hay movimientos registrados para este filtro.
            </div>
          ) : (
            filteredTx.map((tx) => (
              <div
                key={tx.id}
                className="px-5 py-4 flex justify-between items-center hover:bg-surfaceElevated/40 transition-colors gap-4"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      tx.type === 'earning'
                        ? 'bg-success/15 text-success'
                        : 'bg-primary/15 text-primary'
                    }`}
                  >
                    {tx.type === 'earning' ? <DollarSign size={18} /> : <ArrowUpRight size={18} />}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-textMain truncate">
                      {tx.type === 'earning' ? 'Entrega completada' : 'Retiro de fondos'}
                    </p>
                    <p className="text-xs text-textMuted font-mono tabular-nums mt-0.5">
                      {new Date(tx.date).toLocaleDateString()}
                      {tx.orderId ? ` · ${tx.orderId}` : ''}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p
                    className={`text-sm font-bold font-mono tabular-nums ${
                      tx.type === 'earning' ? 'text-success' : 'text-textMain'
                    }`}
                  >
                    {tx.type === 'earning' ? '+' : '-'}${tx.amount.toFixed(2)}
                  </p>
                  <p className="text-xs text-textMuted mt-0.5">
                    {tx.status === 'completed' ? 'Completado' : 'Pendiente'}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </PageShell>
  );
};

// 5. Profile
const Profile = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const navigate = useNavigate();
  const [editingCard, setEditingCard] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const [tempCard, setTempCard] = useState(store.driver.cardNumber || '');
  const [tempProfile, setTempProfile] = useState({
    name: store.driver.name,
    email: store.driver.email,
    phone: store.driver.phone,
  });

  const affiliatedBusinesses = store.driver.affiliatedBusinesses || [];

  const saveCard = () => {
    store.updateDriver({ cardNumber: tempCard });
    setEditingCard(false);
    store.showToast('Tarjeta bancaria actualizada.');
  };

  const saveProfile = () => {
    store.updateDriver(tempProfile);
    setEditingProfile(false);
    store.showToast('Datos personales actualizados.');
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        store.updateDriver({ avatar: reader.result as string });
        store.showToast('Foto de perfil actualizada.');
      };
      reader.readAsDataURL(file);
    }
  };

  return (
    <PageShell>
      <PageHeader
        title="Mi Perfil"
        subtitle="Información personal y negocios afiliados"
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Driver Identity & Quick Config */}
        <div className="lg:col-span-4">
          <div className="bg-surface border border-surfaceHighlight rounded-2xl p-6 flex flex-col h-full">
            <div className="text-center mb-6">
              <div className="w-28 h-28 rounded-full border-2 border-primary/60 mx-auto mb-4 overflow-hidden relative group">
                <DriverAvatar
                  src={store.driver.avatar}
                  name={store.driver.name}
                  sizeClass="w-full h-full border-0"
                />
                <label
                  aria-label="Cambiar foto de perfil"
                  className="absolute inset-0 bg-black/55 flex items-center justify-center opacity-0 group-hover:opacity-100 cursor-pointer transition-opacity text-white"
                >
                  <Camera size={22} />
                  <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
                </label>
              </div>

              <h2 className="text-xl font-bold text-textMain">{store.driver.name}</h2>
              {store.driver.username && (
                <p className="text-xs font-mono text-primary mt-0.5">@{store.driver.username}</p>
              )}
              <p className="text-xs text-textMuted mt-0.5">{store.driver.email}</p>

              <div className="flex items-center justify-center gap-1.5 mt-3 text-sm text-textMain">
                <Star size={15} className="text-amber-400" fill="currentColor" />
                <span className="font-mono tabular-nums font-semibold">
                  {store.driver.rating.toFixed(1)}
                </span>
                <span className="text-textMuted text-xs">
                  ({store.driver.totalRatings} reseñas) · Cuenta activa
                </span>
              </div>
            </div>

            <div className="space-y-3 mt-auto pt-5 border-t border-surfaceHighlight">
              {/* Bank Card Block */}
              {!editingCard ? (
                <div className="bg-surfaceElevated border border-surfaceHighlight rounded-xl p-3.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CreditCard size={16} className="text-primary shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs text-textMuted">Tarjeta USD</p>
                      <p className="text-xs font-mono tabular-nums text-textMain truncate">
                        {store.driver.cardNumber || 'Sin registrar'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingCard(true)}
                    className="text-xs font-semibold text-primary hover:underline shrink-0"
                  >
                    Editar
                  </button>
                </div>
              ) : (
                <div className="bg-surfaceElevated border border-surfaceHighlight p-4 rounded-xl space-y-3">
                  <label className="text-xs font-medium text-textMuted block">Tarjeta USD</label>
                  <input
                    value={tempCard}
                    onChange={(e) => setTempCard(e.target.value)}
                    className="w-full min-h-[40px] bg-surface border border-surfaceHighlight rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-textMain focus:outline-none focus:border-primary"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={saveCard}
                      className="flex-1 min-h-[38px] bg-primary hover:bg-primaryHover text-white rounded-xl text-xs font-semibold transition-colors"
                    >
                      Guardar
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCard(false)}
                      className="flex-1 min-h-[38px] bg-surface hover:bg-surfaceHighlight border border-surfaceHighlight text-textMuted rounded-xl text-xs font-medium transition-colors"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Personal Info, Affiliated Businesses, Stats & Account */}
        <div className="lg:col-span-8 space-y-6">
          {/* Personal Data */}
          <section className="bg-surface border border-surfaceHighlight rounded-2xl p-6">
            <div className="flex justify-between items-center mb-5 pb-3 border-b border-surfaceHighlight">
              <h3 className="text-base font-semibold text-textMain flex items-center gap-2">
                <User size={18} className="text-primary" />
                <span>Datos personales</span>
              </h3>
              {!editingProfile ? (
                <button
                  type="button"
                  onClick={() => setEditingProfile(true)}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  Editar
                </button>
              ) : (
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={saveProfile}
                    className="text-xs font-semibold text-success hover:underline"
                  >
                    Guardar
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingProfile(false)}
                    className="text-xs font-medium text-textMuted hover:text-textMain"
                  >
                    Cancelar
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <p className="text-xs text-textMuted font-medium">Nombre completo</p>
                {editingProfile ? (
                  <input
                    value={tempProfile.name}
                    onChange={(e) => setTempProfile({ ...tempProfile, name: e.target.value })}
                    className="w-full min-h-[40px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3 py-2 text-sm text-textMain focus:outline-none focus:border-primary"
                  />
                ) : (
                  <p className="text-sm font-medium text-textMain">{store.driver.name}</p>
                )}
              </div>
              <div className="space-y-1">
                <p className="text-xs text-textMuted font-medium">Correo electrónico</p>
                {editingProfile ? (
                  <input
                    type="email"
                    value={tempProfile.email}
                    onChange={(e) => setTempProfile({ ...tempProfile, email: e.target.value })}
                    className="w-full min-h-[40px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3 py-2 text-sm text-textMain focus:outline-none focus:border-primary"
                  />
                ) : (
                  <p className="text-sm font-medium text-textMain truncate">{store.driver.email}</p>
                )}
              </div>
              <div className="space-y-1">
                <p className="text-xs text-textMuted font-medium">Teléfono</p>
                {editingProfile ? (
                  <input
                    value={tempProfile.phone}
                    onChange={(e) => setTempProfile({ ...tempProfile, phone: e.target.value })}
                    className="w-full min-h-[40px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3 py-2 text-sm font-mono tabular-nums text-textMain focus:outline-none focus:border-primary"
                  />
                ) : (
                  <p className="text-sm font-medium font-mono tabular-nums text-textMain">
                    {store.driver.phone || 'Sin especificar'}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Affiliated Businesses (Read-only, assigned by WooCommerce/Dokan vendors) */}
          <section className="bg-surface border border-surfaceHighlight rounded-2xl p-6">
            <div className="flex justify-between items-center mb-5 pb-3 border-b border-surfaceHighlight">
              <h3 className="text-base font-semibold text-textMain flex items-center gap-2">
                <Building2 size={18} className="text-primary" />
                <span>Negocios afiliados</span>
              </h3>
              <span className="text-xs font-mono text-textMuted">
                {affiliatedBusinesses.length} {affiliatedBusinesses.length === 1 ? 'comercio' : 'comercios'}
              </span>
            </div>

            {affiliatedBusinesses.length > 0 ? (
              <div className="divide-y divide-surfaceHighlight">
                {affiliatedBusinesses.map((biz) => (
                  <div key={biz.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-textMain truncate">{biz.name}</p>
                      {biz.email && <p className="text-xs text-textMuted truncate">{biz.email}</p>}
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`text-xs font-semibold ${
                          biz.status === 'active' ? 'text-success' : 'text-amber-400'
                        }`}
                      >
                        {biz.status === 'active' ? 'Activo' : 'Pendiente'}
                      </span>
                      <p className="text-xs font-mono text-textMuted mt-0.5">{biz.id}</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-textMuted leading-relaxed">
                Aún no tienes negocios asignados. Los vendedores de WooCommerce y Dokan te agregarán directamente a su red de repartidores desde su panel.
              </p>
            )}
          </section>

          {/* Stats Grid */}
          <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-surface p-4 rounded-2xl border border-surfaceHighlight">
              <p className="text-textMuted text-xs flex items-center gap-1.5 mb-2">
                <Box size={14} /> Entregas
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-textMain">
                {store.driver.totalDeliveries}
              </p>
            </div>
            <div className="bg-surface p-4 rounded-2xl border border-surfaceHighlight">
              <p className="text-textMuted text-xs flex items-center gap-1.5 mb-2">
                <TrendingUp size={14} /> Éxito
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-success">
                {store.driver.successRate}%
              </p>
            </div>
            <div className="bg-surface p-4 rounded-2xl border border-surfaceHighlight">
              <p className="text-textMuted text-xs flex items-center gap-1.5 mb-2">
                <Clock size={14} /> Tiempo
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-textMain">
                {store.driver.averageTime}
              </p>
            </div>
            <div className="bg-surface p-4 rounded-2xl border border-surfaceHighlight">
              <p className="text-textMuted text-xs flex items-center gap-1.5 mb-2">
                <DollarSign size={14} /> Total
              </p>
              <p className="text-2xl font-bold font-mono tabular-nums text-primary">
                ${store.driver.totalEarned.toFixed(0)}
              </p>
            </div>
          </section>

          {/* Account Actions */}
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => {
                store.logout();
                navigate('/login');
              }}
              className="bg-surface hover:bg-surfaceElevated p-4 rounded-2xl flex items-center justify-between group transition-colors border border-surfaceHighlight"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center">
                  <LogOut size={18} className="text-textMuted group-hover:text-primary transition-colors" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-semibold text-textMain group-hover:text-primary transition-colors">
                    Cerrar sesión
                  </p>
                  <p className="text-xs text-textMuted">Salir de tu cuenta</p>
                </div>
              </div>
              <ChevronRight size={18} className="text-textMuted" />
            </button>

            <button
              type="button"
              onClick={() => setShowDeleteModal(true)}
              className="bg-surface hover:bg-red-500/10 border border-surfaceHighlight hover:border-red-500/40 p-4 rounded-2xl flex items-center justify-between group transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-500/15 flex items-center justify-center">
                  <Trash2 size={18} className="text-red-400" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-semibold text-red-400">Eliminar cuenta</p>
                  <p className="text-xs text-red-400/75">Borrar datos permanentemente</p>
                </div>
              </div>
              <ChevronRight size={18} className="text-red-400/60" />
            </button>
          </section>
        </div>
      </div>

      <ConfirmModal
        isOpen={showDeleteModal}
        title="Eliminar cuenta de conductor"
        message="Esta acción eliminará permanentemente tu perfil, historial de entregas y datos bancarios. ¿Deseas continuar?"
        confirmLabel="Eliminar cuenta"
        confirmVariant="danger"
        onConfirm={() => {
          setShowDeleteModal(false);
          store.logout();
          navigate('/login');
        }}
        onCancel={() => setShowDeleteModal(false)}
      />
    </PageShell>
  );
};

// 6. Login
const Login = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (store.authChecking) {
    return <AuthLoadingSplash />;
  }

  if (store.session) {
    return <Navigate to="/" replace />;
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!identifier.trim() || !password) {
      setErrorMsg('Ingresa tu nombre de usuario (o correo) y contraseña.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await loginWithSupabase({ identifier, password });
      store.handleAuthSuccess(result.session, result.profilePatch);
      navigate('/', { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al iniciar sesión en Supabase.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-background">
      <div className="w-full max-w-md bg-surface border border-surfaceHighlight rounded-2xl p-6 sm:p-8 shadow-2xl">
        <div className="text-center mb-8">
          <div className="w-14 h-14 bg-primary/15 border border-primary/30 rounded-2xl mx-auto mb-4 flex items-center justify-center">
            <Bike size={28} className="text-primary" />
          </div>
          <h1 className="text-3xl font-bold text-textMain tracking-tight">
            Merqba <span className="text-primary">Delivery</span>
          </h1>
          <p className="text-textMuted text-sm mt-1">Inicia sesión con tu cuenta de repartidor</p>
        </div>

        {errorMsg && (
          <div className="mb-5 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button type="button" onClick={() => setErrorMsg(null)} className="text-red-300 hover:text-white shrink-0">
              <X size={14} />
            </button>
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-5">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-textMain block">
              Nombre de usuario o correo
            </label>
            <div className="relative">
              <User className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
              <input
                type="text"
                required
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="w-full min-h-[46px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-4 py-3 text-sm text-textMain placeholder:text-textMuted/60 focus:outline-none focus:border-primary transition-colors"
                placeholder="usuario o correo@ejemplo.com"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium text-textMain block">Contraseña</label>
            <div className="relative">
              <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full min-h-[46px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-11 py-3 text-sm text-textMain placeholder:text-textMuted/60 focus:outline-none focus:border-primary transition-colors"
                placeholder="••••••••"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label="Mostrar u ocultar contraseña"
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-textMuted hover:text-textMain transition-colors"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[46px] bg-primary hover:bg-primaryHover disabled:opacity-60 text-white font-semibold rounded-xl transition-colors active:scale-[0.99] text-sm"
          >
            {submitting ? 'Verificando...' : 'Iniciar sesión'}
          </button>
        </form>

        <p className="mt-7 text-center text-textMuted text-sm">
          ¿No tienes cuenta?{' '}
          <button
            type="button"
            onClick={() => navigate('/register')}
            className="text-primary font-semibold hover:underline"
          >
            Regístrate en Supabase
          </button>
        </p>
      </div>

      <p className="mt-8 text-xs text-textMuted/70">
        © 2026 Merqba Delivery. Todos los derechos reservados.
      </p>
    </div>
  );
};

// 7. Register
const Register = ({ store }: { store: ReturnType<typeof useAppStore> }) => {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedConfirmation, setSubmittedConfirmation] = useState(false);

  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [vehicleType, setVehicleType] = useState('');
  const [licensePlate, setLicensePlate] = useState('');
  const [documentFile, setDocumentFile] = useState<File | null>(null);

  if (store.authChecking) {
    return <AuthLoadingSplash />;
  }

  if (store.session) {
    return <Navigate to="/" replace />;
  }

  const handleNext = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (step === 1) {
      if (username.trim().length < 3) {
        setErrorMsg('El nombre de usuario debe tener al menos 3 caracteres.');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('La contraseña debe tener al menos 6 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Las contraseñas no coinciden.');
        return;
      }
      setStep(2);
      return;
    }

    setSubmitting(true);
    try {
      const result = await registerWithSupabase({
        username,
        fullName: name,
        email,
        phone,
        password,
        vehicleType,
        licensePlate,
      });

      if (result.session) {
        store.handleAuthSuccess(result.session, result.profilePatch);
        navigate('/', { replace: true });
      } else {
        setSubmittedConfirmation(true);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo registrar en Supabase.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBack = () => {
    setErrorMsg(null);
    if (step === 2) setStep(1);
    else navigate('/login');
  };

  if (submittedConfirmation) {
    return (
      <div className="min-h-screen bg-background text-textMain flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-surface border border-surfaceHighlight rounded-2xl p-8 text-center">
          <div className="w-14 h-14 rounded-2xl bg-success/15 border border-success/30 text-success flex items-center justify-center mx-auto mb-5">
            <CheckCircle2 size={28} />
          </div>
          <h1 className="text-2xl font-bold text-textMain mb-2">Cuenta registrada</h1>
          <p className="text-sm text-textMuted leading-relaxed mb-6">
            Tu usuario <span className="font-mono text-textMain">@{username.trim()}</span> quedó registrado en Supabase. Revisa tu correo (<span className="text-textMain">{email}</span>) para confirmar la cuenta e iniciar sesión.
          </p>
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="w-full min-h-[46px] bg-primary hover:bg-primaryHover text-white font-semibold rounded-xl text-sm transition-colors"
          >
            Ir al inicio de sesión
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-textMain flex flex-col">
      <header className="px-6 py-4 flex items-center gap-4 border-b border-surfaceHighlight bg-surface">
        <button
          type="button"
          onClick={handleBack}
          aria-label="Volver"
          className="min-h-[40px] min-w-[40px] flex items-center justify-center hover:bg-surfaceElevated rounded-xl transition-colors"
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="text-lg font-bold">Registro de Conductor</h1>
      </header>

      <div className="flex-1 p-6 flex items-center justify-center">
        <div className="w-full max-w-md bg-surface border border-surfaceHighlight rounded-2xl p-6 sm:p-8">
          <div className="mb-7">
            <div className="flex justify-between items-end mb-2.5">
              <div>
                <p className="text-primary text-xs font-semibold mb-1">
                  {step === 1 ? 'Paso 1 de 2' : 'Paso 2 de 2'}
                </p>
                <h2 className="text-2xl font-bold text-textMain">
                  {step === 1 ? 'Cuenta y datos personales' : 'Información del vehículo'}
                </h2>
              </div>
              <span className="text-textMuted text-xs font-mono tabular-nums font-semibold">
                {step === 1 ? '50%' : '100%'}
              </span>
            </div>
            <div className="w-full bg-surfaceElevated rounded-full h-1.5 overflow-hidden">
              <div
                className="bg-primary h-full transition-all duration-300"
                style={{ width: step === 1 ? '50%' : '100%' }}
              />
            </div>
            <p className="mt-3 text-textMuted text-sm leading-relaxed">
              {step === 1
                ? 'Crea tu nombre de usuario y contraseña para registrarte en Supabase.'
                : 'Indícanos tu medio de transporte y sube tu documento de identidad.'}
            </p>
          </div>

          {errorMsg && (
            <div className="mb-5 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center gap-2">
              <AlertCircle size={16} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleNext} className="space-y-4">
            {step === 1 ? (
              <>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Nombre de usuario</label>
                  <div className="relative">
                    <AtSign className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-4 py-2.5 text-sm font-mono text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="juan_delivery"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Nombre completo</label>
                  <div className="relative">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-4 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="Ej. Juan Pérez"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Correo electrónico</label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-4 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="juan@ejemplo.com"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Número de teléfono</label>
                  <div className="relative">
                    <Smartphone className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-4 py-2.5 text-sm font-mono tabular-nums text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="+53 5000 0000"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Contraseña</label>
                  <div className="relative">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-11 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label="Mostrar contraseña"
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-textMuted hover:text-textMain"
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-textMain block">Confirmar contraseña</label>
                  <div className="relative">
                    <RotateCcw className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-11 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      aria-label="Mostrar confirmación de contraseña"
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-textMuted hover:text-textMain"
                    >
                      {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-textMuted block">Tipo de vehículo</label>
                  <select
                    required
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3.5 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                  >
                    <option value="" disabled>
                      Selecciona tu vehículo
                    </option>
                    <option value="bike">Bicicleta / Scooter eléctrico</option>
                    <option value="motorcycle">Motocicleta</option>
                    <option value="car">Automóvil</option>
                    <option value="truck">Camioneta / Furgoneta</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-textMuted block">Número de matrícula</label>
                  <input
                    type="text"
                    required
                    value={licensePlate}
                    onChange={(e) => setLicensePlate(e.target.value)}
                    className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl px-3.5 py-2.5 text-sm font-mono text-textMain focus:outline-none focus:border-primary transition-colors"
                    placeholder="P-123456"
                  />
                </div>

                <div className="space-y-3 pt-2">
                  <div className="flex items-center gap-2 text-primary">
                    <CheckCircle2 size={18} />
                    <h3 className="text-sm font-semibold">Verificación de documento</h3>
                  </div>
                  <p className="text-textMuted text-xs">
                    Sube una foto legible de tu licencia de conducción o carné de identidad.
                  </p>

                  <div className="relative group">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => setDocumentFile(e.target.files?.[0] || null)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                    />
                    <div className="border-2 border-dashed border-primary/40 rounded-2xl p-8 flex flex-col items-center justify-center bg-primary/5 group-hover:bg-primary/10 transition-colors">
                      <div className="w-12 h-12 bg-surfaceElevated border border-surfaceHighlight rounded-xl flex items-center justify-center mb-3 text-primary">
                        <Camera size={24} />
                      </div>
                      <p className="text-textMain text-sm font-semibold mb-1">Haz clic para subir foto</p>
                      <p className="text-textMuted text-xs">JPG o PNG hasta 5 MB</p>
                      {documentFile && (
                        <p className="mt-3 text-success text-xs font-medium flex items-center gap-1.5">
                          <CheckCircle2 size={14} /> {documentFile.name}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}

            <div className="pt-3">
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] bg-primary hover:bg-primaryHover disabled:opacity-60 text-white font-semibold rounded-xl transition-colors active:scale-[0.99] flex items-center justify-center gap-2 text-sm"
              >
                <span>
                  {step === 1
                    ? 'Siguiente'
                    : submitting
                    ? 'Registrando...'
                    : 'Finalizar registro'}
                </span>
                <ChevronRight size={18} />
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

// --- Layout Shell & Auth Guard ---
const AuthLoadingSplash = () => (
  <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-background text-textMain">
    <div className="w-14 h-14 bg-primary/15 border border-primary/30 rounded-2xl mb-4 flex items-center justify-center">
      <Bike size={28} className="text-primary animate-pulse" />
    </div>
    <p className="text-base font-semibold text-textMain">Merqba Delivery</p>
    <p className="text-xs text-textMuted mt-1">Verificando sesión...</p>
  </div>
);

const Layout = ({
  children,
  store,
}: {
  children?: React.ReactNode;
  store: ReturnType<typeof useAppStore>;
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const currentPath = location.pathname === '/' ? 'dashboard' : location.pathname.substring(1);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  if (store.authChecking) {
    return <AuthLoadingSplash />;
  }

  if (!store.session) {
    return <Navigate to="/login" replace />;
  }

  const handleNav = (tab: string) => {
    navigate(tab === 'dashboard' ? '/' : `/${tab}`);
    setSidebarOpen(false);
  };

  return (
    <div className="flex h-screen bg-background text-textMain overflow-hidden font-sans">
      {/* Desktop Sidebar (lg+) */}
      <Sidebar
        currentTab={currentPath}
        onTabChange={handleNav}
        pendingCount={store.activeOrders.length}
        balance={store.driver.balance}
        onLogout={() => {
          setSidebarOpen(false);
          store.logout();
          navigate('/login');
        }}
        className="hidden lg:flex shrink-0 w-72"
      />

      {/* Tablet Drawer Sidebar */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/60 z-40 lg:hidden backdrop-blur-sm transition-opacity"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <div
        className={`fixed inset-y-0 left-0 z-50 w-72 transform transition-transform duration-200 ease-out lg:hidden ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <Sidebar
          currentTab={currentPath}
          onTabChange={handleNav}
          pendingCount={store.activeOrders.length}
          balance={store.driver.balance}
          onLogout={() => {
            setSidebarOpen(false);
            store.logout();
            navigate('/login');
          }}
          className="flex h-full shadow-2xl"
        />
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Cerrar menú"
          className="absolute top-4 right-4 text-textMuted hover:text-textMain p-2"
        >
          <X size={20} />
        </button>
      </div>

      <main className="flex-1 relative h-full overflow-y-auto bg-background scroll-smooth">
        {/* Tablet Top Header (md to lg) */}
        <div className="hidden md:flex lg:hidden items-center justify-between px-6 py-3.5 bg-surface/90 backdrop-blur-md border-b border-surfaceHighlight sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Abrir menú"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center hover:bg-surfaceElevated rounded-xl text-textMain transition-colors"
            >
              <Menu size={22} />
            </button>
            <span className="font-bold text-lg text-textMain whitespace-nowrap">
              Merqba <span className="text-primary">Delivery</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleNav('profile')}
            className="flex items-center gap-2.5 text-sm font-medium text-textMain"
          >
            <DriverAvatar src={store.driver.avatar} name={store.driver.name} sizeClass="w-8 h-8" />
            <span>{store.driver.name.split(' ')[0]}</span>
          </button>
        </div>

        {/* Main Content */}
        <div className="min-h-full w-full">{children}</div>

        {/* Toast Notification */}
        {store.toast && (
          <div className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-[90] max-w-sm bg-surfaceElevated border border-surfaceHighlight text-textMain px-4 py-3 rounded-xl shadow-2xl flex items-center justify-between gap-3">
            <span className="text-sm font-medium">{store.toast.message}</span>
            <button
              type="button"
              onClick={store.clearToast}
              aria-label="Cerrar aviso"
              className="text-textMuted hover:text-textMain shrink-0"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Mobile Bottom Nav (< md) */}
        <BottomNav
          currentTab={currentPath}
          onTabChange={handleNav}
          pendingCount={store.activeOrders.length}
        />
      </main>
    </div>
  );
};

export default function App() {
  const store = useAppStore();

  return (
    <Router>
      <Routes>
        <Route path="/login" element={<Login store={store} />} />
        <Route path="/register" element={<Register store={store} />} />
        <Route
          path="/"
          element={
            <Layout store={store}>
              <Dashboard store={store} />
            </Layout>
          }
        />
        <Route
          path="/my-orders"
          element={
            <Layout store={store}>
              <MyOrders store={store} />
            </Layout>
          }
        />
        <Route
          path="/history"
          element={
            <Layout store={store}>
              <History store={store} />
            </Layout>
          }
        />
        <Route
          path="/earnings"
          element={
            <Layout store={store}>
              <Earnings store={store} />
            </Layout>
          }
        />
        <Route
          path="/profile"
          element={
            <Layout store={store}>
              <Profile store={store} />
            </Layout>
          }
        />
        <Route
          path="*"
          element={<Navigate to={store.session ? '/' : '/login'} replace />}
        />
      </Routes>
    </Router>
  );
}