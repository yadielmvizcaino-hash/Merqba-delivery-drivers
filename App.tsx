import React, { useState, useMemo, useEffect, useRef } from 'react';
import { HashRouter as Router, Routes, Route, useLocation, useNavigate, Navigate } from 'react-router-dom';
import { BottomNav } from './components/BottomNav';
import { Sidebar } from './components/Sidebar';
import { OrderCard } from './components/OrderCard';
import { ActiveOrderCard } from './components/ActiveOrderCard';
import { MOCK_DRIVER, MOCK_ORDERS, MOCK_TRANSACTIONS } from './services/mockData';
import { fetchPedidosFromSupabase, isSupabaseConfigured, updatePedidoStatusInSupabase } from './services/pedidosMapper';
import {
  deactivateRepartidorAccount,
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
  const ordersRef = useRef<Order[]>(orders);
  const transactionsRef = useRef<Transaction[]>(transactions);
  const handledOrderIdsRef = useRef<string[]>(handledOrderIds);

  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  useEffect(() => {
    transactionsRef.current = transactions;
  }, [transactions]);

  useEffect(() => {
    handledOrderIdsRef.current = handledOrderIds;
  }, [handledOrderIds]);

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

  const normalizeVendorName = (value: string): string =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  const allowedVendors = useMemo(() => {
    return new Set(
      (driver.affiliatedBusinesses || [])
        .filter((b) => b.status === 'active')
        .map((b) => normalizeVendorName(b.name))
        .filter(Boolean)
    );
  }, [driver.affiliatedBusinesses]);

  const matchesDriverStore = useMemo(() => {
    return (order: Order) => {
      if (allowedVendors.size === 0) return false;
      const candidates = [
        order.storeName,
        order.rawPedido?.line_item_shop_name,
        order.rawPedido?.shipping_company,
        order.rawPedido?.billing_company,
      ].filter((v): v is string => Boolean(v && v.trim()));
      return candidates.some((c) => allowedVendors.has(normalizeVendorName(c)));
    };
  }, [allowedVendors]);

  const matchesDriverStoreRef = useRef(matchesDriverStore);
  useEffect(() => {
    matchesDriverStoreRef.current = matchesDriverStore;
  }, [matchesDriverStore]);

  // Derive active, available, and history orders strictly scoped to driver's assigned stores
  const activeOrders = orders.filter(
    (o) =>
      [OrderStatus.ACCEPTED, OrderStatus.PENDING_PICKUP, OrderStatus.IN_TRANSIT].includes(o.status) &&
      matchesDriverStore(o)
  );

  const availableOrders = orders.filter(
    (o) => o.status === OrderStatus.PENDING && matchesDriverStore(o)
  );

  const historyOrders = useMemo(() => {
    return orders.filter((o) => {
      if (![OrderStatus.DELIVERED, OrderStatus.COMPLETED, OrderStatus.CANCELLED].includes(o.status)) {
        return false;
      }
      if (!handledOrderIds.includes(o.id)) {
        return false;
      }
      return matchesDriverStore(o);
    });
  }, [orders, handledOrderIds, matchesDriverStore]);

  const revertCancelledEarnings = (cancelledOrders: Order[]) => {
    if (cancelledOrders.length === 0) return;
    const cancelledNumbers = new Set(cancelledOrders.map((o) => o.orderNumber));
    const currentTxs = transactionsRef.current;
    const removedTxs = currentTxs.filter(
      (t) => t.type === 'earning' && t.orderId && cancelledNumbers.has(t.orderId)
    );

    if (removedTxs.length > 0) {
      const removedAmount = removedTxs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
      setTransactions((curr) =>
        curr.filter((t) => !(t.type === 'earning' && t.orderId && cancelledNumbers.has(t.orderId)))
      );
      setDriver((d) => ({
        ...d,
        balance: Math.max(0, d.balance - removedAmount),
        totalEarned: Math.max(0, d.totalEarned - removedAmount),
        totalDeliveries: Math.max(0, d.totalDeliveries - removedTxs.length),
      }));
    }
  };

  const applySyncedOrders = (liveOrders: Order[]) => {
    const isDriverStore = matchesDriverStoreRef.current;
    const prevById = new Map<string, Order>(ordersRef.current.map((o) => [o.id, o]));
    const newlyCancelled = liveOrders.filter((o) => {
      if (o.status !== OrderStatus.CANCELLED) return false;
      if (!isDriverStore(o)) return false;
      const prev = prevById.get(o.id);
      return prev && prev.status !== OrderStatus.CANCELLED;
    });

    const allCancelled = liveOrders.filter(
      (o) => o.status === OrderStatus.CANCELLED && isDriverStore(o)
    );
    revertCancelledEarnings(allCancelled);

    // Credit earnings when WooCommerce / store marks a driver-handled order as completed
    const creditedNumbers = new Set(
      transactionsRef.current.filter((t) => t.type === 'earning' && t.orderId).map((t) => t.orderId!)
    );
    const newlyCompleted = liveOrders.filter((o) => {
      if (o.status !== OrderStatus.COMPLETED) return false;
      if (!isDriverStore(o)) return false;
      if (!handledOrderIdsRef.current.includes(o.id)) return false;
      if (creditedNumbers.has(o.orderNumber)) return false;
      const prev = prevById.get(o.id);
      return prev ? prev.status !== OrderStatus.COMPLETED : true;
    });

    if (newlyCompleted.length > 0) {
      const addedTxs: Transaction[] = newlyCompleted.map((o, idx) => ({
        id: `t-${Date.now()}-${idx}`,
        type: 'earning',
        amount: o.earnings,
        status: 'completed',
        date: new Date().toISOString(),
        orderId: o.orderNumber,
      }));
      const addedAmount = newlyCompleted.reduce((sum, o) => sum + (Number(o.earnings) || 0), 0);
      setTransactions((curr) => [...addedTxs, ...curr]);
      setDriver((d) => ({
        ...d,
        balance: d.balance + addedAmount,
        totalEarned: d.totalEarned + addedAmount,
        totalDeliveries: d.totalDeliveries + newlyCompleted.length,
      }));
    }

    if (newlyCancelled.length > 0) {
      const list = newlyCancelled.map((o) => o.orderNumber).join(', ');
      showToast(`Pedido ${list} cancelado por el cliente (no cuenta como ganancia).`, 'error');
    }

    ordersRef.current = liveOrders;
    setOrders(liveOrders);
  };

  useEffect(() => {
    if (!session) {
      const resetOrders = supabaseEnabled ? [] : MOCK_ORDERS;
      ordersRef.current = resetOrders;
      setOrders(resetOrders);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(supabaseEnabled);
    const syncPedidos = (isInitial = false) => {
      Promise.all([
        fetchPedidosFromSupabase(),
        !isInitial ? restoreSessionFromCookies().catch(() => null) : Promise.resolve(null),
      ])
        .then(([liveOrders, restored]) => {
          if (active && restored?.profilePatch) {
            setDriver((prev) => ({
              ...prev,
              ...restored.profilePatch,
            }));
          }
          if (active && liveOrders !== null) {
            applySyncedOrders(liveOrders);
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
      const [liveOrders, restored] = await Promise.all([
        fetchPedidosFromSupabase(),
        restoreSessionFromCookies().catch(() => null),
      ]);
      if (restored?.profilePatch) {
        setDriver((prev) => ({
          ...prev,
          ...restored.profilePatch,
        }));
      }
      if (liveOrders !== null) {
        applySyncedOrders(liveOrders);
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
    if (!target || target.status === OrderStatus.CANCELLED || !matchesDriverStore(target)) return;
    markOrderHandled(orderId);
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status: OrderStatus.ACCEPTED } : o))
    );
    syncOrderBackend(orderId, OrderStatus.ACCEPTED);
    showToast(`Pedido ${target.orderNumber} aceptado.`);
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
    if (newStatus === OrderStatus.COMPLETED) return;
    const target = ordersRef.current.find((o) => o.id === orderId);
    if (!target || !matchesDriverStore(target)) return;
    if (target.status === OrderStatus.CANCELLED && newStatus !== OrderStatus.CANCELLED) {
      showToast(`El pedido ${target.orderNumber} fue cancelado por el cliente.`, 'error');
      return;
    }

    markOrderHandled(orderId);
    syncOrderBackend(orderId, newStatus);

    if (newStatus === OrderStatus.CANCELLED) {
      revertCancelledEarnings([target]);
    }

    setOrders((prev) =>
      prev.map((o) => {
        if (o.id === orderId) {
          if (newStatus === OrderStatus.DELIVERED) {
            showToast(`Pedido ${o.orderNumber} marcado como entregado.`);
          } else if (newStatus === OrderStatus.PENDING_PICKUP) {
            showToast(`Pedido ${o.orderNumber} marcado como pendiente a recoger.`);
          } else if (newStatus === OrderStatus.IN_TRANSIT) {
            showToast(`Pedido ${o.orderNumber} en camino.`);
          } else if (newStatus === OrderStatus.CANCELLED) {
            showToast(`Pedido ${o.orderNumber} cancelado (sin ganancia).`, 'info');
          }
          return { ...o, status: newStatus };
        }
        return o;
      })
    );
  };

  const startTripForAcceptedOrders = () => {
    const accepted = ordersRef.current.filter((o) => o.status === OrderStatus.ACCEPTED && matchesDriverStore(o));
    if (accepted.length === 0) return;

    const acceptedIds = new Set(accepted.map((o) => o.id));
    accepted.forEach((o) => {
      markOrderHandled(o.id);
      syncOrderBackend(o.id, OrderStatus.PENDING_PICKUP);
    });

    setOrders((prev) =>
      prev.map((o) => (acceptedIds.has(o.id) ? { ...o, status: OrderStatus.PENDING_PICKUP } : o))
    );

    showToast(
      accepted.length === 1
        ? `Pedido ${accepted[0].orderNumber} marcado como pendiente a recoger.`
        : `${accepted.length} pedidos marcados como pendientes a recoger.`
    );
  };

  const startTransitForPendingPickupOrders = () => {
    const pendingPickup = ordersRef.current.filter(
      (o) => o.status === OrderStatus.PENDING_PICKUP && matchesDriverStore(o)
    );
    if (pendingPickup.length === 0) return;

    const ppIds = new Set(pendingPickup.map((o) => o.id));
    pendingPickup.forEach((o) => {
      markOrderHandled(o.id);
      syncOrderBackend(o.id, OrderStatus.IN_TRANSIT);
    });

    setOrders((prev) =>
      prev.map((o) => (ppIds.has(o.id) ? { ...o, status: OrderStatus.IN_TRANSIT } : o))
    );

    showToast(
      pendingPickup.length === 1
        ? `Viaje iniciado: pedido ${pendingPickup[0].orderNumber} en camino.`
        : `Viaje iniciado: ${pendingPickup.length} pedidos en camino.`
    );
  };

  const completeTripForInTransitOrders = () => {
    const inTransit = ordersRef.current.filter((o) => o.status === OrderStatus.IN_TRANSIT && matchesDriverStore(o));
    if (inTransit.length === 0) return;

    const inTransitIds = new Set(inTransit.map((o) => o.id));
    inTransit.forEach((o) => {
      markOrderHandled(o.id);
      syncOrderBackend(o.id, OrderStatus.DELIVERED);
    });

    setOrders((prev) =>
      prev.map((o) => (inTransitIds.has(o.id) ? { ...o, status: OrderStatus.DELIVERED } : o))
    );

    showToast(
      inTransit.length === 1
        ? `Pedido ${inTransit[0].orderNumber} entregado y movido al historial.`
        : `${inTransit.length} pedidos entregados y movidos al historial.`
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

  const deactivateAccount = async (): Promise<boolean> => {
    if (activeOrders.length > 0) {
      showToast(
        'No puedes desactivar tu cuenta mientras tengas entregas activas en curso. Completa o libera tus pedidos primero.',
        'error'
      );
      return false;
    }

    try {
      await deactivateRepartidorAccount(session?.accessToken);
      if (session?.userId) {
        try {
          localStorage.removeItem(`merqba_history_orders_${session.userId}`);
        } catch {
          // Ignore storage cleanup errors
        }
      }
      setSession(null);
      setDriver(MOCK_DRIVER);
      setOrders(supabaseEnabled ? [] : MOCK_ORDERS);
      showToast('Tu cuenta ha sido desactivada conservando tu historial.', 'info');
      return true;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo desactivar tu cuenta en Supabase.';
      showToast(msg, 'error');
      return false;
    }
  };

  const refreshProfile = async (silent = false) => {
    try {
      const restored = await restoreSessionFromCookies();
      if (restored?.profilePatch) {
        setDriver((prev) => ({
          ...prev,
          ...restored.profilePatch,
        }));
      }
      if (!silent) {
        showToast('Perfil y negocios asociados actualizados.', 'info');
      }
    } catch {
      if (!silent) {
        showToast('No se pudo actualizar los negocios asociados.', 'error');
      }
    }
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
    refreshProfile,
    acceptOrder,
    cancelOrder,
    updateOrderStatus,
    startTripForAcceptedOrders,
    startTransitForPendingPickupOrders,
    completeTripForInTransitOrders,
    requestWithdrawal,
    handleAuthSuccess,
    logout,
    deactivateAccount,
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
  isLoading = false,
  onConfirm,
  onCancel,
}: {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  confirmVariant?: 'primary' | 'danger';
  isLoading?: boolean;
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
            disabled={isLoading}
            onClick={onCancel}
            className="min-h-[42px] px-5 py-2 rounded-xl text-sm font-medium text-textMuted hover:text-textMain hover:bg-surfaceElevated transition-colors disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={onConfirm}
            className={`min-h-[42px] px-5 py-2 rounded-xl text-sm font-semibold transition-colors disabled:opacity-60 ${
              confirmVariant === 'danger'
                ? 'bg-red-600 hover:bg-red-700 text-white'
                : 'bg-gradient-to-r from-primary to-brandAmber hover:brightness-110 text-onPrimary'
            }`}
          >
            {isLoading ? 'Procesando...' : confirmLabel}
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
  const totalEarnings = activeOrders
    .filter((o) => o.status !== OrderStatus.CANCELLED)
    .reduce((sum, o) => sum + (Number(o.earnings) || 0), 0);
  const currency = activeOrders[0]?.currency || 'USD';

  const content = (
    <div className="flex items-center justify-between gap-4 w-full">
      <div className="flex items-center gap-3.5 min-w-0">
        <div className="w-12 h-12 rounded-xl bg-success/15 border border-success/30 flex items-center justify-center text-success shrink-0">
          <Wallet size={22} />
        </div>
        <div className="min-w-0">
          <span className="text-xs font-medium text-textMuted">Ganancias de envío</span>
          <p className="text-2xl sm:text-3xl font-bold tabular-nums text-success mt-0.5">
            +${totalEarnings.toFixed(2)}{' '}
            <span className="text-xs font-medium text-textMuted">{currency}</span>
          </p>
        </div>
      </div>

      {onClick && <ChevronRight size={18} className="text-textMuted shrink-0" />}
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
                  ? 'bg-primary text-onPrimary font-semibold'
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
        (() => {
          const activeVendors = (store.driver.affiliatedBusinesses || []).filter(
            (b) => b.status === 'active'
          );
          const vendorNames = activeVendors.map((b) => b.name).join(', ');
          return (
            <div className="text-center py-16 px-4 bg-surface/60 rounded-2xl border border-dashed border-surfaceHighlight">
              <div className="w-12 h-12 rounded-2xl bg-surfaceElevated border border-surfaceHighlight flex items-center justify-center mx-auto mb-4 text-textMuted">
                <Package size={24} />
              </div>
              <p className="text-base font-semibold text-textMain mb-1">
                {activeVendors.length === 0
                  ? 'Sin vendedor asociado activo'
                  : 'No hay envíos disponibles'}
              </p>
              <p className="text-sm text-textMuted mb-5 max-w-md mx-auto">
                {activeVendors.length === 0
                  ? 'Solo puedes ver pedidos de los negocios asociados a tu cuenta. Verifica tus negocios afiliados en tu perfil.'
                  : hasActiveFilters
                    ? 'Ningún pedido coincide con tus filtros actuales.'
                    : `No hay pedidos pendientes para ${vendorNames} en este momento.`}
              </p>
              {activeVendors.length === 0 ? (
                <button
                  type="button"
                  onClick={() => navigate('/profile')}
                  className="min-h-[42px] px-5 py-2 bg-gradient-to-r from-primary to-brandAmber hover:brightness-110 text-onPrimary text-sm font-semibold rounded-xl transition-all"
                >
                  Ver Mi Perfil
                </button>
              ) : (
                hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="min-h-[42px] px-5 py-2 bg-primary hover:bg-primaryHover text-onPrimary text-sm font-semibold rounded-xl transition-colors"
                  >
                    Limpiar filtros
                  </button>
                )
              )}
            </div>
          );
        })()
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
    if (order.status === OrderStatus.ACCEPTED) nextStatus = OrderStatus.PENDING_PICKUP;
    else if (order.status === OrderStatus.PENDING_PICKUP) nextStatus = OrderStatus.IN_TRANSIT;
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

      {store.activeOrders.length > 0 && (() => {
        const acceptedOrders = store.activeOrders.filter((o) => o.status === OrderStatus.ACCEPTED);
        const pendingPickupOrders = store.activeOrders.filter((o) => o.status === OrderStatus.PENDING_PICKUP);
        const inTransitOrders = store.activeOrders.filter((o) => o.status === OrderStatus.IN_TRANSIT);
        const hasAccepted = acceptedOrders.length > 0;
        const hasPending = pendingPickupOrders.length > 0;

        const labelText = hasAccepted
          ? `${acceptedOrders.length} ${acceptedOrders.length === 1 ? 'pedido aceptado' : 'pedidos aceptados'}`
          : hasPending
          ? `${pendingPickupOrders.length} ${pendingPickupOrders.length === 1 ? 'pedido pendiente a recoger' : 'pedidos pendientes a recoger'}`
          : `${inTransitOrders.length} ${inTransitOrders.length === 1 ? 'pedido en camino' : 'pedidos en camino'}`;

        const descText = hasAccepted
          ? 'Pasa tus pedidos a pendiente a recoger'
          : hasPending
          ? 'Marca tus pedidos pendientes como en camino'
          : 'Pulsa para marcar todas tus entregas activas como entregadas';

        const btnText = hasAccepted
          ? 'Comenzar viaje (Pendiente a recoger)'
          : hasPending
          ? 'Marcar en camino'
          : inTransitOrders.length === 1
          ? 'Marcar como entregado'
          : 'Marcar todos como entregados';

        const handleAction = () => {
          if (hasAccepted) store.startTripForAcceptedOrders();
          else if (hasPending) store.startTransitForPendingPickupOrders();
          else store.completeTripForInTransitOrders();
        };

        return (
          <div className="mb-6 bg-surface border border-surfaceHighlight rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0">
                <Truck size={20} />
              </div>
              <div>
                <p className="text-sm font-bold text-textMain">{labelText}</p>
                <p className="text-xs text-textMuted">{descText}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleAction}
              className="w-full sm:w-auto min-h-[44px] px-6 py-2.5 bg-gradient-to-r from-primary to-brandAmber hover:brightness-110 text-onPrimary font-semibold text-sm rounded-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap shadow-lg shadow-primary/20"
            >
              <Truck size={18} />
              <span>{btnText}</span>
            </button>
          </div>
        );
      })()}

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
            className="min-h-[44px] px-6 py-2.5 bg-gradient-to-r from-primary to-brandAmber hover:brightness-110 text-onPrimary text-sm font-semibold rounded-xl transition-all"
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
                      ? 'bg-primary text-onPrimary'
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
            className="min-h-[44px] px-6 py-2.5 bg-gradient-to-r from-primary to-brandAmber hover:brightness-110 text-onPrimary text-sm font-semibold rounded-xl transition-all"
          >
            Ver pedidos disponibles
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredHistory.map((order) => (
            <OrderCard key={order.id} order={order} onAction={() => {}} variant="compact" />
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
            className="w-full min-h-[46px] bg-gradient-to-r from-primary to-brandAmber hover:brightness-110 disabled:bg-none disabled:bg-surfaceElevated disabled:text-textMuted text-onPrimary font-semibold text-sm rounded-xl transition-all flex items-center justify-center gap-2 disabled:cursor-not-allowed"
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
                  txFilter === tab.id ? 'bg-primary text-onPrimary' : 'text-textMuted hover:text-textMain'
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
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [refreshingBiz, setRefreshingBiz] = useState(false);

  useEffect(() => {
    store.refreshProfile(true);
  }, []);

  const [tempCard, setTempCard] = useState(store.driver.cardNumber || '');
  const [tempProfile, setTempProfile] = useState({
    name: store.driver.name,
    email: store.driver.email,
    phone: store.driver.phone,
  });

  const affiliatedBusinesses = store.driver.affiliatedBusinesses || [];

  const handleRefreshBusinesses = async () => {
    setRefreshingBiz(true);
    await store.refreshProfile(false);
    setRefreshingBiz(false);
  };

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
                      className="flex-1 min-h-[38px] bg-primary hover:bg-primaryHover text-onPrimary rounded-xl text-xs font-semibold transition-colors"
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
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono text-textMuted">
                  {affiliatedBusinesses.length} {affiliatedBusinesses.length === 1 ? 'comercio' : 'comercios'}
                </span>
                <button
                  type="button"
                  onClick={handleRefreshBusinesses}
                  disabled={refreshingBiz}
                  className="text-xs font-semibold text-primary hover:underline flex items-center gap-1 disabled:opacity-50"
                >
                  <RefreshCw size={12} className={refreshingBiz ? 'animate-spin' : ''} />
                  <span>Actualizar</span>
                </button>
              </div>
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
              onClick={() => {
                if (store.activeOrders.length > 0) {
                  store.showToast(
                    'No puedes desactivar tu cuenta mientras tengas entregas activas en curso.',
                    'error'
                  );
                  return;
                }
                setShowDeleteModal(true);
              }}
              className="bg-surface hover:bg-red-500/10 border border-surfaceHighlight hover:border-red-500/40 p-4 rounded-2xl flex items-center justify-between group transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-500/15 flex items-center justify-center">
                  <Trash2 size={18} className="text-red-400" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-semibold text-red-400">Desactivar cuenta</p>
                  <p className="text-xs text-red-400/75">Bloquear acceso y conservar historial</p>
                </div>
              </div>
              <ChevronRight size={18} className="text-red-400/60" />
            </button>
          </section>
        </div>
      </div>

      <ConfirmModal
        isOpen={showDeleteModal}
        title="Desactivar cuenta de conductor"
        message="Tu cuenta quedará desactivada y ya no podrás iniciar sesión hasta que un administrador la reactive, pero todos tus datos e historial de entregas se conservarán como respaldo. ¿Deseas continuar?"
        confirmLabel="Desactivar cuenta"
        confirmVariant="danger"
        isLoading={deletingAccount}
        onConfirm={async () => {
          setDeletingAccount(true);
          const ok = await store.deactivateAccount();
          setDeletingAccount(false);
          if (ok) {
            setShowDeleteModal(false);
            navigate('/login');
          }
        }}
        onCancel={() => {
          if (!deletingAccount) setShowDeleteModal(false);
        }}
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
      setErrorMsg('Ingresa tu nombre de usuario y contraseña.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await loginWithSupabase({ identifier, password });
      store.handleAuthSuccess(result.session, result.profilePatch);
      navigate('/', { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error al iniciar sesión.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 bg-background">
      <div className="w-full max-w-md bg-surface border border-surfaceHighlight rounded-2xl p-6 sm:p-8 shadow-2xl">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center bg-black px-3 py-1.5 rounded-2xl border border-surfaceHighlight mb-3">
            <img
              src="/assets/aistudio/merqba_logo_HD_fe5c172d.png"
              alt="Merqba"
              referrerPolicy="no-referrer"
              className="h-12 w-auto object-contain"
            />
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-brandAmber">
            Drivers
          </p>
          <p className="text-textMuted text-sm mt-2">Inicia sesión con tu cuenta de repartidor</p>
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
              Nombre de usuario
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
                placeholder="Ej. juan_delivery"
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
            className="w-full min-h-[46px] bg-gradient-to-r from-primary to-brandAmber hover:brightness-110 disabled:opacity-60 text-onPrimary font-semibold rounded-xl transition-all active:scale-[0.99] text-sm"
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
            Crear cuenta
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
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  if (store.authChecking) {
    return <AuthLoadingSplash />;
  }

  if (store.session) {
    return <Navigate to="/" replace />;
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanUsername = username.trim();
    if (cleanUsername.includes('@')) {
      setErrorMsg('Usa un nombre de usuario, no un correo electrónico.');
      return;
    }
    if (cleanUsername.length < 3) {
      setErrorMsg('El nombre de usuario debe tener al menos 3 caracteres.');
      return;
    }
    if (!phone.trim()) {
      setErrorMsg('Ingresa tu número de teléfono.');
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

    setSubmitting(true);
    try {
      const result = await registerWithSupabase({
        username: cleanUsername,
        phone: phone.trim(),
        password,
      });

      if (result.session) {
        store.handleAuthSuccess(result.session, result.profilePatch);
        navigate('/', { replace: true });
      } else {
        setErrorMsg(
          'Usuario creado, pero tu proyecto de autenticación requiere desactivar "Confirm email" para iniciar sesión solo con nombre de usuario.'
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo completar el registro.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBack = () => {
    setErrorMsg(null);
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-background text-textMain flex flex-col">
      <header className="px-6 py-4 flex items-center justify-between gap-4 border-b border-surfaceHighlight bg-black">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            aria-label="Volver"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center hover:bg-surfaceElevated rounded-xl transition-colors"
          >
            <ArrowLeft size={20} />
          </button>
          <h1 className="text-lg font-bold">Registro de Conductor</h1>
        </div>
        <img
          src="/assets/aistudio/merqba_logo_HD_fe5c172d.png"
          alt="Merqba"
          referrerPolicy="no-referrer"
          className="h-7 w-auto object-contain rounded-md hidden sm:block"
        />
      </header>

      <div className="flex-1 p-6 flex items-center justify-center">
        <div className="w-full max-w-md bg-surface border border-surfaceHighlight rounded-2xl p-6 sm:p-8">
          <div className="mb-7">
            <h2 className="text-2xl font-bold text-textMain mb-1">Crea tu cuenta</h2>
            <p className="text-textMuted text-sm leading-relaxed">
              Ingresa tu nombre de usuario, teléfono y contraseña para comenzar.
            </p>
          </div>

          {errorMsg && (
            <div className="mb-5 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center gap-2">
              <AlertCircle size={16} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleRegister} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-textMain block">Nombre de usuario</label>
              <div className="relative">
                <User className="absolute left-3.5 top-1/2 -translate-y-1/2 text-textMuted" size={18} />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/[\s@]+/g, ''))}
                  className="w-full min-h-[44px] bg-surfaceElevated border border-surfaceHighlight rounded-xl pl-11 pr-4 py-2.5 text-sm text-textMain focus:outline-none focus:border-primary transition-colors"
                  placeholder="juan_delivery"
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

            <div className="pt-3">
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] bg-gradient-to-r from-primary to-brandAmber hover:brightness-110 disabled:opacity-60 text-onPrimary font-semibold rounded-xl transition-all active:scale-[0.99] flex items-center justify-center gap-2 text-sm"
              >
                <span>{submitting ? 'Registrando...' : 'Finalizar registro'}</span>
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
    <img
      src="/assets/aistudio/merqba_logo_HD_fe5c172d.png"
      alt="Merqba"
      referrerPolicy="no-referrer"
      className="h-12 w-auto object-contain rounded-xl mb-4"
    />
    <div className="w-6 h-6 border-2 border-primary/25 border-t-primary rounded-full animate-spin mb-3" />
    <p className="text-xs text-textMuted">Verificando sesión...</p>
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
        {/* Mobile Top Header (< md) */}
        <div className="flex md:hidden items-center justify-between px-4 py-2.5 bg-black/95 backdrop-blur-md border-b border-surfaceHighlight sticky top-0 z-30">
          <div className="flex items-center gap-2">
            <img
              src="/assets/aistudio/merqba_logo_HD_fe5c172d.png"
              alt="Merqba"
              referrerPolicy="no-referrer"
              className="h-8 w-auto object-contain rounded-lg"
            />
            <span className="text-[10px] font-semibold uppercase tracking-wider text-brandAmber whitespace-nowrap">
              Drivers
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleNav('profile')}
            aria-label="Ir a mi perfil"
            className="flex items-center gap-2 text-xs font-medium text-textMain min-h-[40px]"
          >
            <DriverAvatar src={store.driver.avatar} name={store.driver.name} sizeClass="w-8 h-8" />
          </button>
        </div>

        {/* Tablet Top Header (md to lg) */}
        <div className="hidden md:flex lg:hidden items-center justify-between px-6 py-3 bg-black/95 backdrop-blur-md border-b border-surfaceHighlight sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Abrir menú"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center hover:bg-surfaceElevated rounded-xl text-textMain transition-colors"
            >
              <Menu size={22} />
            </button>
            <img
              src="/assets/aistudio/merqba_logo_HD_fe5c172d.png"
              alt="Merqba"
              referrerPolicy="no-referrer"
              className="h-8 w-auto object-contain rounded-lg"
            />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-brandAmber whitespace-nowrap">
              Drivers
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