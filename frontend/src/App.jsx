import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Shield, ShieldCheck, Lock, Mail, User, Eye, EyeOff, 
  ShoppingCart, Tag, PlusCircle, Globe, Wallet, CheckCircle, CheckCircle2,
  AlertTriangle, MessageSquare, Send, X, UserPlus, UserCheck, Terminal,
  MapPin, Phone, CreditCard, QrCode, ArrowRight, Trash2, ChevronLeft, Package,
  Wifi, WifiOff, Key, RefreshCw, Printer, Coins, Sparkles, Download, FileText,
  Users, Bell, BellOff, Truck, MapPin as MapPinIcon, RotateCcw, ExternalLink,
  Link as LinkIcon, Hash, Loader2, CircleCheck, CircleX, Flag, ClipboardList
} from 'lucide-react';

async function getDynamicRoomKey(roomId) {
  const enc = new TextEncoder();
  const roomSecret = `NEXUS_CHAT_ROOM_SALT_2026_${roomId}`;
  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    enc.encode(roomSecret),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode(`SALT_${roomId}`),
      iterations: 100000,
      hash: "SHA-256"
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptText(plainText, roomId) {
  try {
    const key = await getDynamicRoomKey(roomId);
    const enc = new TextEncoder();
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv },
      key,
      enc.encode(plainText)
    );
    
    const combined = new Uint8Array(iv.length + encrypted.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(encrypted), iv.length);
    
    return btoa(String.fromCharCode(...combined));
  } catch (err) {
    console.error("AES-256-GCM Encryption Error:", err);
    return plainText;
  }
}

async function decryptText(cipherBase64, roomId) {
  try {
    const binaryStr = atob(cipherBase64);
    const combined = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      combined[i] = binaryStr.charCodeAt(i);
    }
    
    const iv = combined.slice(0, 12);
    const data = combined.slice(12);
    const key = await getDynamicRoomKey(roomId);
    
    const decrypted = await window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv },
      key,
      data
    );
    
    return new TextDecoder().decode(decrypted);
  } catch (err) {
    return cipherBase64;
  }
}

export default function App() {
  const host = typeof window !== 'undefined' ? (window.location.hostname || 'localhost') : 'localhost';
  
  const isProduction = host.includes('vercel.app') || host.includes('onrender.com');

  const apiBaseUrl = isProduction 
    ? 'https://nexus-secure-backend.onrender.com' 
    : `http://${host}:8000`;

  const wsBaseUrl = isProduction 
    ? 'wss://nexus-secure-backend.onrender.com' 
    : `ws://${host}:8000`;

  const [db, setDb] = useState({
    globalMessages: [],
    privateMessages: {},
    orders: []
  });

  const [decryptedCache, setDecryptedCache] = useState({});
  const [activeView, setActiveView] = useState('marketplace'); 
  const [authModal, setAuthModal] = useState(null); 
  const [userProfileModal, setUserProfileModal] = useState(null);
  const [activePrivateChat, setActivePrivateChat] = useState(null);
  
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('nexus_user');
    return saved ? JSON.parse(saved) : null;
  });

  const [cultBalance, setCultBalance] = useState(0.0);
  const [topUpModalOpen, setTopUpModalOpen] = useState(false);
  const [topUpAmount, setTopUpAmount] = useState(10);
  const [utrInput, setUtrInput] = useState('');
  const [topUpError, setTopUpError] = useState('');
  const [topUpReceipt, setTopUpReceipt] = useState(null);
  
  const [wsConnected, setWsConnected] = useState(false);
  const [cart, setCart] = useState([]);
  const [shippingForm, setShippingForm] = useState({
    fullName: '',
    phone: '',
    address: '',
    city: '',
    postalCode: '',
    country: 'India'
  });
  const [paymentMethod, setPaymentMethod] = useState('cult_wallet');
  const [lastOrder, setLastOrder] = useState(null);
  const [lastReceipt, setLastReceipt] = useState(null);
  const [toastMessage, setToastMessage] = useState('');

  const [showPassword, setShowPassword] = useState(false);
  const [authForm, setAuthForm] = useState({ email: '', username: '', password: '', confirmPassword: '', role: 'buyer' });
  const [authError, setAuthError] = useState('');
  const [chatInput, setChatInput] = useState('');

  const globalWsRef = useRef(null);
  const privateWsRef = useRef(null);
  const chatScrollRef = useRef(null);

  const [items, setItems] = useState([]);
  const [newProduct, setNewProduct] = useState({ title: '', price: '', desc: '' });
  
  // Group chat state
  const [groups, setGroups] = useState([]);
  const [activeGroupChat, setActiveGroupChat] = useState(null);
  const [groupMessages, setGroupMessages] = useState({});
  const [newGroupForm, setNewGroupForm] = useState({ name: '', description: '', members: '' });
  const [groupWsRefs, setGroupWsRefs] = useState({});
  const [createGroupModal, setCreateGroupModal] = useState(false);
  
  // Notifications state
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifWsRef, setNotifWsRef] = useState(null);
  const [notifPreferences, setNotifPreferences] = useState({
    email_enabled: false,
    push_enabled: true,
    order_updates: true,
    delivery_updates: true,
    payment_updates: true,
    chat_messages: true,
    marketing: false
  });
  const [notifCenterOpen, setNotifCenterOpen] = useState(false);
  
  // Deliveries state
  const [deliveries, setDeliveries] = useState([]);
  const [sellerOrders, setSellerOrders] = useState([]);
  
  // Web3 state
  const [web3Connected, setWeb3Connected] = useState(false);
  const [web3Account, setWeb3Account] = useState(null);

  // Seller dashboard state
  const [shipTracking, setShipTracking] = useState({});
  const [shipCarrier, setShipCarrier] = useState({});
  const [shipEstimated, setShipEstimated] = useState({});
  const [shippingOrderId, setShippingOrderId] = useState(null);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3500);
  };

  const fetchMarketItems = async () => {
    try {
      const res = await fetch(`${apiBaseUrl}/api/items`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setItems(data);
        }
      }
    } catch (err) {
      console.warn("Backend API offline:", err);
    }
  };

  const fetchWalletBalance = async (username, token) => {
    if (!username || !token) return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/wallet/${username}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setCultBalance(data.cultBalance);
      }
    } catch (err) {
      console.warn("Could not fetch wallet balance:", err);
    }
  };

  const fetchUserOrders = async (username, token) => {
    if (!username || !token) return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/orders/${username}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setDb(prev => ({ ...prev, orders: data }));
      }
    } catch (err) {
      console.warn("Could not fetch user orders:", err);
    }
  };

  // ============ GROUP CHAT FUNCTIONS ============
  
  const fetchGroups = async () => {
    if (!user || !user.token) return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/groups`, {
        headers: { 'Authorization': `Bearer ${user.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setGroups(data);
      }
    } catch (err) {
      console.warn("Could not fetch groups:", err);
    }
  };

  const createGroup = async (e) => {
    e.preventDefault();
    if (!newGroupForm.name || !user) return;
    
    const members = newGroupForm.members.split(',').map(m => m.trim()).filter(m => m);
    
    try {
      const res = await fetch(`${apiBaseUrl}/api/groups`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${user.token}`
        },
        body: JSON.stringify({
          name: newGroupForm.name,
          description: newGroupForm.description,
          members
        })
      });
      
      if (res.ok) {
        await fetchGroups();
        setNewGroupForm({ name: '', description: '', members: '' });
        setCreateGroupModal(false);
        showToast("Group created successfully!");
      }
    } catch (err) {
      console.warn("Could not create group:", err);
    }
  };

  const connectGroupWS = useCallback((groupId) => {
    if (!user || !user.token) return;
    
    try {
      const ws = new WebSocket(`${wsBaseUrl}/ws/chat/group/${groupId}?token=${user.token}`);
      
      ws.onmessage = async (event) => {
        try {
          const data = JSON.parse(event.data);
          setGroupMessages(prev => {
            const existing = prev[groupId] || [];
            if (existing.some(m => m.id === data.id && m.timestamp === data.timestamp)) {
              return prev;
            }
            const updated = [...existing, data];
            processDecryption(updated, `group_${groupId}`);
            return { ...prev, [groupId]: updated };
          });
        } catch (e) {
          console.error("Failed to parse group WS message:", e);
        }
      };
      
      ws.onclose = () => {
        setTimeout(() => connectGroupWS(groupId), 3000);
      };
      
      setGroupWsRefs(prev => ({ ...prev, [groupId]: ws }));
    } catch (err) {
      console.warn("Group WebSocket error:", err);
    }
  }, [user, wsBaseUrl]);

  const sendGroupMessage = async (e, groupId) => {
    e.preventDefault();
    if (!chatInput.trim() || !user) return;
    
    const roomId = `group_${groupId}`;
    const encryptedText = await encryptText(chatInput, roomId);
    const newMsg = {
      id: Date.now(),
      sender: user.username,
      text: encryptedText,
      timestamp: new Date().toISOString()
    };
    
    const ws = groupWsRefs.current?.[groupId];
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(newMsg));
    }
    
    setChatInput('');
  };

  // ============ NOTIFICATION FUNCTIONS ============
  
  const fetchNotificationPreferences = async () => {
    if (!user || !user.token) return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/notifications/preferences`, {
        headers: { 'Authorization': `Bearer ${user.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setNotifPreferences({
          email_enabled: data.email_enabled,
          push_enabled: data.push_enabled,
          order_updates: data.order_updates,
          delivery_updates: data.delivery_updates,
          payment_updates: data.payment_updates,
          chat_messages: data.chat_messages,
          marketing: data.marketing
        });
      }
    } catch (err) {
      console.warn("Could not fetch notification preferences:", err);
    }
  };

  const updateNotificationPreferences = async (prefs) => {
    if (!user || !user.token) return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/notifications/preferences`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${user.token}`
        },
        body: JSON.stringify(prefs)
      });
      if (res.ok) {
        setNotifPreferences(prefs);
        showToast("Notification preferences updated");
      }
    } catch (err) {
      console.warn("Could not update notification preferences:", err);
    }
  };

  const fetchNotifications = async () => {
    if (!user || !user.token) return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/notifications`, {
        headers: { 'Authorization': `Bearer ${user.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setNotifications(data);
        setUnreadCount(data.filter(n => !n.is_read).length);
      }
    } catch (err) {
      console.warn("Could not fetch notifications:", err);
    }
  };

  const markNotificationRead = async (id) => {
    if (!user || !user.token) return;
    try {
      await fetch(`${apiBaseUrl}/api/notifications/${id}/read`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${user.token}` }
      });
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
      setUnreadCount(prev => Math.max(0, prev - 1));
    } catch (err) {
      console.warn("Could not mark notification read:", err);
    }
  };

  const connectNotificationWS = useCallback(() => {
    if (!user || !user.token) return;
    
    try {
      const ws = new WebSocket(`${wsBaseUrl}/ws/notifications?token=${user.token}`);
      
      ws.onmessage = async (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'notification') {
            setNotifications(prev => [data.data, ...prev]);
            setUnreadCount(prev => prev + 1);
            showToast(`${data.data.title}: ${data.data.message}`);
          } else if (data.type === 'unread_count') {
            setUnreadCount(data.count);
          }
        } catch (e) {
          console.error("Failed to parse notification WS message:", e);
        }
      };
      
      ws.onclose = () => {
        setTimeout(connectNotificationWS, 5000);
      };
      
      setNotifWsRef(ws);
    } catch (err) {
      console.warn("Notification WebSocket error:", err);
    }
  }, [user, wsBaseUrl]);

  // ============ DELIVERY FUNCTIONS ============
  
  const fetchDeliveries = async () => {
    if (!user || !user.token) return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/deliveries/${user.username}`, {
        headers: { 'Authorization': `Bearer ${user.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setDeliveries(data);
      }
    } catch (err) {
      console.warn("Could not fetch deliveries:", err);
    }
  };

  const fetchSellerOrders = async () => {
    if (!user || !user.token || user.role !== 'seller') return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/seller/orders`, {
        headers: { 'Authorization': `Bearer ${user.token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setSellerOrders(data);
      }
    } catch (err) {
      console.warn("Could not fetch seller orders:", err);
    }
  };

  const shipOrder = async (orderId, trackingNumber, carrier, estimatedDelivery) => {
    if (!user || !user.token) return;
    setShippingOrderId(orderId);
    try {
      const res = await fetch(`${apiBaseUrl}/api/seller/orders/${orderId}/ship`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${user.token}`
        },
        body: JSON.stringify({ tracking_number: trackingNumber, carrier, estimated_delivery: estimatedDelivery })
      });
      
      if (res.ok) {
        showToast("Order shipped successfully!");
        await fetchSellerOrders();
        await fetchDeliveries();
        // Clear form data
        setShipTracking(prev => { const n = {...prev}; delete n[orderId]; return n; });
        setShipCarrier(prev => { const n = {...prev}; delete n[orderId]; return n; });
        setShipEstimated(prev => { const n = {...prev}; delete n[orderId]; return n; });
      }
    } catch (err) {
      console.warn("Could not ship order:", err);
    } finally {
      setShippingOrderId(null);
    }
  };

  const confirmDelivery = async (orderId) => {
    if (!user || !user.token) return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/orders/${orderId}/confirm-delivery`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${user.token}` }
      });
      
      if (res.ok) {
        showToast("Delivery confirmed!");
        await fetchDeliveries();
        await fetchUserOrders(user.username, user.token);
      }
    } catch (err) {
      console.warn("Could not confirm delivery:", err);
    }
  };

  // Helper functions for status styling
  const getOrderStatusStyle = (status) => {
    switch (status) {
      case 'Escrow Locked / Processing': return 'bg-amber-950/40 border-amber-500 text-amber-400';
      case 'shipped': return 'bg-cyan-950/40 border-cyan-500 text-cyan-400';
      case 'delivered': return 'bg-emerald-950/40 border-emerald-500 text-emerald-400';
      case 'completed': return 'bg-emerald-950/40 border-emerald-500 text-emerald-400';
      case 'cancelled': return 'bg-rose-950/40 border-rose-500 text-rose-400';
      case 'Disputed': return 'bg-violet-950/40 border-violet-500 text-violet-400';
      default: return 'bg-slate-950/40 border-slate-500 text-slate-400';
    }
  };

  const getDeliveryStatusStyle = (status) => {
    switch (status) {
      case 'ready_for_shipment': return 'bg-slate-950/40 border-slate-500 text-slate-400';
      case 'shipped': return 'bg-cyan-950/40 border-cyan-500 text-cyan-400';
      case 'out_for_delivery': return 'bg-amber-950/40 border-amber-500 text-amber-400';
      case 'delivered': return 'bg-emerald-950/40 border-emerald-500 text-emerald-400';
      case 'confirmed': return 'bg-emerald-950/40 border-emerald-500 text-emerald-400';
      default: return 'bg-slate-950/40 border-slate-500 text-slate-400';
    }
  };

  const getNotificationTypeStyle = (type) => {
    switch (type) {
      case 'order_created':
      case 'order_shipped':
      case 'order_confirmed':
        return 'badge-info';
      case 'delivery_created':
      case 'delivery_update':
        return 'badge-warning';
      case 'delivery_confirmed':
        return 'badge-success';
      case 'payment_received':
      case 'web3_payment_verified':
        return 'badge-success';
      case 'chat_message':
        return 'badge-neutral';
      default:
        return 'badge-neutral';
    }
  };

  // ============ WEB3 FUNCTIONS ============
  
  const connectWeb3 = async () => {
    if (typeof window !== 'undefined' && window.ethereum) {
      try {
        const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
        setWeb3Account(accounts[0]);
        setWeb3Connected(true);
        showToast(`Web3 connected: ${accounts[0].slice(0,6)}...${accounts[0].slice(-4)}`);
      } catch (err) {
        console.error("Web3 connection failed:", err);
      }
    } else {
      showToast("MetaMask not installed. Please install MetaMask to use Web3 payments.");
    }
  };

  const verifyWeb3Payment = async (txHash, amount) => {
    if (!user || !user.token) return;
    try {
      const res = await fetch(`${apiBaseUrl}/api/web3/verify-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${user.token}`
        },
        body: JSON.stringify({ tx_hash: txHash, amount })
      });
      
      if (res.ok) {
        const data = await res.json();
        setCultBalance(data.new_balance);
        showToast(`Web3 payment verified! +${amount} CULT credited.`);
      }
    } catch (err) {
      console.warn("Could not verify Web3 payment:", err);
    }
  };

  useEffect(() => {
    fetchMarketItems();
    const interval = setInterval(fetchMarketItems, 4000);
    return () => clearInterval(interval);
  }, [host, apiBaseUrl]);

  useEffect(() => {
    if (user && user.token) {
      localStorage.setItem('nexus_user', JSON.stringify(user));
      fetchWalletBalance(user.username, user.token);
      fetchUserOrders(user.username, user.token);
      fetchNotificationPreferences();
      fetchNotifications();
      connectNotificationWS();
    } else {
      localStorage.removeItem('nexus_user');
      setCultBalance(0.0);
      setNotifications([]);
      setUnreadCount(0);
    }
  }, [user]);

  const processDecryption = async (msgList, roomId) => {
    for (const m of msgList) {
      if (m.text && !decryptedCache[`${roomId}_${m.text}`]) {
        const plain = await decryptText(m.text, roomId);
        setDecryptedCache(prev => ({ ...prev, [`${roomId}_${m.text}`]: plain }));
      }
    }
  };

  useEffect(() => {
    if (!user || !user.token) return;

    const connectGlobalWS = () => {
      try {
        const ws = new WebSocket(`${wsBaseUrl}/ws/chat/global?token=${user.token}`);

        ws.onopen = () => {
          setWsConnected(true);
        };

        ws.onmessage = async (event) => {
          try {
            const data = JSON.parse(event.data);
            setDb(prev => {
              if (prev.globalMessages.some(m => m.id === data.id && m.timestamp === data.timestamp)) {
                return prev;
              }
              const updated = [...prev.globalMessages, data];
              processDecryption(updated, 'global');
              return { ...prev, globalMessages: updated };
            });
          } catch (e) {
            console.error("Failed to parse WebSocket packet:", e);
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          setTimeout(connectGlobalWS, 3000);
        };

        ws.onerror = () => {
          setWsConnected(false);
          ws.close();
        };

        globalWsRef.current = ws;
      } catch (err) {
        console.warn("Global WebSocket error:", err);
      }
    };

    connectGlobalWS();

    return () => {
      if (globalWsRef.current) globalWsRef.current.close();
    };
  }, [user, host, wsBaseUrl]);

  const getPrivateChatKey = (u1, u2) => [u1, u2].sort().join('_');

  useEffect(() => {
    if (!user || !user.token || !activePrivateChat || activeView !== 'private_chat') return;

    const chatRoomId = getPrivateChatKey(user.username, activePrivateChat);
    const connectPrivateWS = () => {
      try {
        const ws = new WebSocket(`${wsBaseUrl}/ws/chat/private/${chatRoomId}?token=${user.token}`);

        ws.onmessage = async (event) => {
          try {
            const data = JSON.parse(event.data);
            setDb(prev => {
              const existing = prev.privateMessages[chatRoomId] || [];
              if (existing.some(m => m.id === data.id && m.timestamp === data.timestamp)) {
                return prev;
              }
              const updated = [...existing, data];
              processDecryption(updated, chatRoomId);
              return {
                ...prev,
                privateMessages: {
                  ...prev.privateMessages,
                  [chatRoomId]: updated
                }
              };
            });
          } catch (e) {
            console.error("Failed to parse private WS message:", e);
          }
        };

        privateWsRef.current = ws;
      } catch (err) {
        console.warn("Private WS error:", err);
      }
    };

    connectPrivateWS();

    return () => {
      if (privateWsRef.current) privateWsRef.current.close();
    };
  }, [user, activePrivateChat, activeView, host, wsBaseUrl]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [db.globalMessages, db.privateMessages, activeView, activePrivateChat]);

  const addToCart = (item) => {
    setCart(prevCart => {
      const existing = prevCart.find(i => i.id === item.id);
      if (existing) {
        return prevCart.map(i => i.id === item.id ? { ...i, qty: i.qty + 1 } : i);
      }
      return [...prevCart, { ...item, qty: 1 }];
    });
    showToast(`Added "${item.title}" to Cart!`);
  };

  const removeFromCart = (id) => {
    setCart(prevCart => prevCart.filter(item => item.id !== id));
  };

  const updateCartQty = (id, delta) => {
    setCart(prevCart => prevCart.map(item => {
      if (item.id === id) {
        const newQty = item.qty + delta;
        return newQty > 0 ? { ...item, qty: newQty } : item;
      }
      return item;
    }));
  };

  const cartTotalCULT = cart.reduce((sum, item) => sum + (parseFloat(item.price) * item.qty), 0).toFixed(2);
  const cartTotalINR = (parseFloat(cartTotalCULT) * 100).toLocaleString('en-IN');

  const handleAddressSubmit = (e) => {
    e.preventDefault();
    if (!shippingForm.fullName || !shippingForm.phone || !shippingForm.address || !shippingForm.city) {
      showToast("Please fill in all required shipping details.");
      return;
    }
    setActiveView('checkout_payment');
  };

  const processOrderPayment = async () => {
    const totalNum = parseFloat(cartTotalCULT);

    if (paymentMethod === 'cult_wallet' && cultBalance < totalNum) {
      showToast(`Insufficient CULT Balance! You need ${totalNum} CULT. Please top up your wallet.`);
      return;
    }

    const orderId = 'NEX-' + Math.floor(100000 + Math.random() * 900000);
    const receiptId = 'REC-' + Math.floor(10000000 + Math.random() * 90000000);
    
    const receiptObj = {
      receiptId: receiptId,
      orderId: orderId,
      date: new Date().toLocaleString(),
      customerName: shippingForm.fullName,
      customerPhone: shippingForm.phone,
      address: `${shippingForm.address}, ${shippingForm.city} - ${shippingForm.postalCode}`,
      paymentMethod: paymentMethod === 'cult_wallet' ? 'CULT Virtual Wallet' : paymentMethod === 'qr_code' ? 'UPI / Google Pay (Prajjwal Maurya)' : 'Web3 Escrow',
      items: cart.map(i => ({ title: i.title, seller: i.seller, qty: i.qty, priceCULT: i.price, subtotal: (parseFloat(i.price) * i.qty).toFixed(2) })),
      totalCULT: cartTotalCULT,
      totalINR: cartTotalINR,
      status: 'Escrow Locked & Verified'
    };

    const newOrder = {
      id: orderId,
      username: user.username,
      items: [...cart],
      total: cartTotalCULT,
      shipping: { ...shippingForm },
      paymentMethod: paymentMethod,
      timestamp: new Date().toLocaleString(),
      status: 'Escrow Locked / Processing',
      receipt: receiptObj
    };

    try {
      const res = await fetch(`${apiBaseUrl}/api/orders`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${user.token}`
        },
        body: JSON.stringify(newOrder)
      });

      if (!res.ok) {
        const err = await res.json();
        showToast(err.detail || "Order processing failed.");
        return;
      }

      if (paymentMethod === 'cult_wallet') {
        setCultBalance(prev => prev - totalNum);
      }
    } catch (err) {
      console.warn("Could not save order to backend:", err);
    }

    setDb(prev => ({ ...prev, orders: [newOrder, ...prev.orders] }));
    setLastOrder(newOrder);
    setLastReceipt(receiptObj);
    setCart([]);
    setActiveView('order_confirmed');
  };

  const handleTopUpSubmit = async (e) => {
    e.preventDefault();
    setTopUpError('');

    if (!user) return;
    if (!utrInput || utrInput.trim().length !== 12 || !/^\d{12}$/.test(utrInput.strip ? utrInput.strip() : utrInput.trim())) {
      setTopUpError("Invalid UTR Reference Number. Please enter the exact 12-digit numeric UPI Ref / UTR / RRN from your UPI app receipt.");
      return;
    }

    try {
      const res = await fetch(`${apiBaseUrl}/api/wallet/topup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${user.token}`
        },
        body: JSON.stringify({
          username: user.username,
          amount: parseFloat(topUpAmount),
          utr_ref: utrInput.trim()
        })
      });

      const data = await res.json();

      if (!res.ok) {
        setTopUpError(data.detail || "UTR verification failed.");
        return;
      }

      setCultBalance(data.cultBalance);
      setTopUpReceipt(data.receipt);
      showToast(`UTR Verified! Credited +${topUpAmount} CULT Coins to your wallet.`);
      setUtrInput('');
    } catch (err) {
      setTopUpError("Backend verification request failed. Ensure server is online.");
    }
  };

  const handleAuthChange = (e) => {
    setAuthForm({ ...authForm, [e.target.name]: e.target.value });
    setAuthError('');
  };

  const submitRegister = async (e) => {
    e.preventDefault();
    if (authForm.password !== authForm.confirmPassword) {
      setAuthError("Passwords do not match!");
      return;
    }
    if (authForm.password.length < 8) {
      setAuthError("Password must be at least 8 characters.");
      return;
    }

    try {
      const res = await fetch(`${apiBaseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: authForm.username,
          email: authForm.email,
          password: authForm.password,
          role: authForm.role
        })
      });

      if (!res.ok) {
        const errData = await res.json();
        setAuthError(errData.detail || "Registration failed.");
        return;
      }

      const data = await res.json();
      setUser({
        username: data.username,
        role: data.role,
        token: data.token,
        isVerified: true
      });
      setCultBalance(0.0);
      setAuthModal(null);
      showToast(`Node initialized: @${data.username} (0 CULT Balance)`);
    } catch (err) {
      setAuthError("Backend offline. Make sure Python server is running.");
    }
  };

  const submitLogin = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${apiBaseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: authForm.username,
          password: authForm.password
        })
      });

      if (!res.ok) {
        const errData = await res.json();
        setAuthError(errData.detail || "Login failed.");
        return;
      }

      const userData = await res.json();
      setUser({
        username: userData.username,
        email: userData.email,
        role: userData.role,
        token: userData.token,
        isVerified: true
      });
      setCultBalance(userData.cultBalance || 0.0);

      setAuthModal(null);
      showToast(`Authenticated: @${userData.username}`);
    } catch (err) {
      setAuthError("Backend connection error.");
    }
  };

  const logout = () => {
    setUser(null);
    setCultBalance(0.0);
    localStorage.removeItem('nexus_user');
    setActiveView('marketplace');
  };

  const sendGlobalMessage = async (e) => {
    e.preventDefault();
    if (!chatInput.trim() || !user) return;
    
    const encryptedText = await encryptText(chatInput, 'global');
    const newMsg = {
      id: Date.now(),
      sender: user.username,
      text: encryptedText,
      timestamp: new Date().toISOString()
    };
    
    if (globalWsRef.current && globalWsRef.current.readyState === WebSocket.OPEN) {
      globalWsRef.current.send(JSON.stringify(newMsg));
    }

    setChatInput('');
  };

  const sendPrivateMessage = async (e) => {
    e.preventDefault();
    if (!chatInput.trim() || !user || !activePrivateChat) return;

    const roomId = getPrivateChatKey(user.username, activePrivateChat);
    const encryptedText = await encryptText(chatInput, roomId);
    const newMsg = {
      id: Date.now(),
      sender: user.username,
      text: encryptedText,
      timestamp: new Date().toISOString()
    };

    if (privateWsRef.current && privateWsRef.current.readyState === WebSocket.OPEN) {
      privateWsRef.current.send(JSON.stringify(newMsg));
    }

    setChatInput('');
  };

  const handleDeployListing = async (e) => {
    e.preventDefault();
    if (!newProduct.title || !newProduct.price || !user) return;

    const itemPayload = {
      title: newProduct.title,
      price: newProduct.price.toString(),
      currency: 'CULT',
      seller: user.username,
      state: 'Available',
      desc: newProduct.desc || 'No description provided.'
    };

    try {
      const res = await fetch(`${apiBaseUrl}/api/items`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${user.token}`
        },
        body: JSON.stringify(itemPayload)
      });
      if (res.ok) {
        await fetchMarketItems();
      }
    } catch (err) {
      console.warn("Could not post item to backend:", err);
    }

    setNewProduct({ title: '', price: '', desc: '' });
    showToast("New item listed on hostel marketplace!");
  };

  const openPrivateChat = (targetUsername) => {
    setUserProfileModal(null);
    setActivePrivateChat(targetUsername);
    setActiveView('private_chat');
  };

  const renderAuthModal = () => {
    if (!authModal) return null;

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-md p-4">
        <div className="bg-slate-950 border border-slate-800 rounded-xl w-full max-w-md overflow-hidden shadow-2xl relative">
          
          <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-slate-800 via-cyan-500 to-slate-800"></div>

          <div className="p-6 border-b border-slate-800 flex justify-between items-center bg-slate-900/50">
            <div className="flex items-center gap-2">
              <Lock className="text-cyan-400 w-5 h-5" />
              <h2 className="text-lg font-mono font-bold text-white tracking-widest uppercase">
                {authModal === 'login' ? 'System Login' : 'Node Registration'}
              </h2>
            </div>
            <button onClick={() => setAuthModal(null)} className="text-slate-500 hover:text-white"><X className="w-5 h-5"/></button>
          </div>

          <form onSubmit={authModal === 'login' ? submitLogin : submitRegister} className="p-6 space-y-4">
            
            {authError && (
              <div className="bg-rose-950/50 border border-rose-900 text-rose-400 p-3 rounded-lg text-sm flex items-center gap-2 font-mono">
                <AlertTriangle className="w-4 h-4 shrink-0"/> {authError}
              </div>
            )}

            {authModal === 'register' && (
              <div className="space-y-1">
                <label className="text-[10px] font-mono text-slate-500 uppercase tracking-widest">Email Node</label>
                <input required type="email" name="email" onChange={handleAuthChange} className="w-full bg-black border border-slate-800 rounded-lg px-4 py-2.5 text-white focus:border-cyan-500 focus:outline-none font-mono text-sm" placeholder="user@secure.net" />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-[10px] font-mono text-slate-500 uppercase tracking-widest">Alias / ID</label>
              <input required type="text" name="username" onChange={handleAuthChange} className="w-full bg-black border border-slate-800 rounded-lg px-4 py-2.5 text-white focus:border-cyan-500 focus:outline-none font-mono text-sm" placeholder="AnonymousUser" />
            </div>

            <div className="space-y-1 relative">
              <label className="text-[10px] font-mono text-slate-500 uppercase tracking-widest">Passphrase</label>
              <div className="relative">
                <input required type={showPassword ? "text" : "password"} name="password" onChange={handleAuthChange} className="w-full bg-black border border-slate-800 rounded-lg pl-4 pr-10 py-2.5 text-white focus:border-cyan-500 focus:outline-none font-mono text-sm" placeholder="••••••••" />
                <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-2.5 text-slate-600 hover:text-cyan-400 transition-colors">
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {authModal === 'register' && (
              <>
                <div className="space-y-1">
                  <label className="text-[10px] font-mono text-slate-500 uppercase tracking-widest">Confirm Passphrase</label>
                  <input required type={showPassword ? "text" : "password"} name="confirmPassword" onChange={handleAuthChange} className="w-full bg-black border border-slate-800 rounded-lg px-4 py-2.5 text-white focus:border-cyan-500 focus:outline-none font-mono text-sm" placeholder="••••••••" />
                </div>

                <div className="pt-2">
                  <label className="text-[10px] font-mono text-slate-500 uppercase tracking-widest block mb-2">Protocol Role</label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className={`border rounded-lg p-3 cursor-pointer transition-all flex flex-col items-center gap-1 ${authForm.role === 'buyer' ? 'bg-cyan-950/40 border-cyan-500' : 'bg-black border-slate-800 hover:border-slate-600'}`}>
                      <input type="radio" name="role" value="buyer" checked={authForm.role === 'buyer'} onChange={handleAuthChange} className="hidden" />
                      <ShoppingCart className={`w-4 h-4 ${authForm.role === 'buyer' ? 'text-cyan-400' : 'text-slate-600'}`} />
                      <span className={`font-mono text-xs ${authForm.role === 'buyer' ? 'text-cyan-400' : 'text-slate-500'}`}>Acquirer</span>
                    </label>
                    <label className={`border rounded-lg p-3 cursor-pointer transition-all flex flex-col items-center gap-1 ${authForm.role === 'seller' ? 'bg-emerald-950/40 border-emerald-500' : 'bg-black border-slate-800 hover:border-slate-600'}`}>
                      <input type="radio" name="role" value="seller" checked={authForm.role === 'seller'} onChange={handleAuthChange} className="hidden" />
                      <Tag className={`w-4 h-4 ${authForm.role === 'seller' ? 'text-emerald-400' : 'text-slate-600'}`} />
                      <span className={`font-mono text-xs ${authForm.role === 'seller' ? 'text-emerald-400' : 'text-slate-500'}`}>Vendor</span>
                    </label>
                  </div>
                </div>
              </>
            )}

            <button type="submit" className="w-full bg-cyan-950 hover:bg-cyan-900 text-cyan-400 border border-cyan-800 font-mono font-bold py-3 rounded-lg transition-all uppercase tracking-widest mt-4">
              {authModal === 'login' ? 'Authenticate' : 'Initialize Node (0 CULT)'}
            </button>

            <div className="text-center pt-3 border-t border-slate-800 mt-4">
              {authModal === 'login' ? (
                <button type="button" onClick={() => setAuthModal('register')} className="text-xs font-mono text-slate-500 hover:text-cyan-400 transition-colors">Establish New Identity?</button>
              ) : (
                <button type="button" onClick={() => setAuthModal('login')} className="text-xs font-mono text-slate-500 hover:text-cyan-400 transition-colors">Existing Identity Login</button>
              )}
            </div>
          </form>
        </div>
      </div>
    );
  };

  const renderTopUpModal = () => {
    if (!topUpModalOpen) return null;

    const inrValue = (topUpAmount * 100).toLocaleString('en-IN');
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=upi://pay?pa=prajjwal5655@okicici%26pn=Prajjwal%20Maurya%26am=${topUpAmount * 100}%26cu=INR`;

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-md p-4" onClick={(e) => { if(e.target === e.currentTarget) { setTopUpModalOpen(false); setTopUpReceipt(null); } }}>
        <div className="bg-slate-950 border border-amber-500/40 rounded-xl w-full max-w-md overflow-hidden shadow-2xl relative">
          
          <div className="p-5 border-b border-slate-800 flex justify-between items-center bg-slate-900/50">
            <div className="flex items-center gap-2">
              <Coins className="text-amber-400 w-5 h-5" />
              <h2 className="text-lg font-mono font-bold text-white tracking-widest uppercase">
                Buy CULT Coins
              </h2>
            </div>
            <button onClick={() => { setTopUpModalOpen(false); setTopUpReceipt(null); }} className="text-slate-500 hover:text-white"><X className="w-5 h-5"/></button>
          </div>

          {topUpReceipt ? (
            <div className="p-6 space-y-5 font-mono">
              <div className="bg-emerald-950/30 border border-emerald-800 rounded-xl p-4 text-center space-y-2">
                <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
                <h3 className="text-white font-bold text-base uppercase">Payment Verified & Credited</h3>
                <p className="text-emerald-400 text-xs">+{topUpReceipt.cultCredited} CULT Coins added to @{topUpReceipt.username}</p>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 space-y-2 text-xs">
                <div className="flex justify-between text-slate-400">
                  <span>Top-Up Serial:</span>
                  <span className="text-cyan-400 font-bold">{topUpReceipt.receiptId}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>12-Digit UTR:</span>
                  <span className="text-amber-400 font-bold">{topUpReceipt.utrRef}</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Amount Paid:</span>
                  <span className="text-white font-bold">₹{topUpReceipt.inrPaid.toLocaleString('en-IN')} INR</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Recipient:</span>
                  <span className="text-white">{topUpReceipt.recipientName} ({topUpReceipt.recipientUPI})</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Timestamp:</span>
                  <span className="text-slate-300">{topUpReceipt.date}</span>
                </div>
              </div>

              <div className="flex gap-2">
                <button onClick={() => window.print()} className="flex-1 bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 py-2.5 rounded-lg text-xs font-bold uppercase tracking-widest flex items-center justify-center gap-1">
                  <Printer className="w-3.5 h-3.5"/> Print Receipt
                </button>
                <button onClick={() => { setTopUpModalOpen(false); setTopUpReceipt(null); }} className="flex-1 bg-amber-500 hover:bg-amber-400 text-slate-950 py-2.5 rounded-lg text-xs font-bold uppercase tracking-widest">
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleTopUpSubmit} className="p-6 space-y-4">
              <div className="bg-amber-950/20 border border-amber-800/50 rounded-lg p-3 text-xs font-mono text-amber-300 flex items-center justify-between">
                <span>Rate: 1 CULT = $1 USD = ₹100 INR</span>
                <Sparkles className="w-4 h-4 text-amber-400"/>
              </div>

              {topUpError && (
                <div className="bg-rose-950/50 border border-rose-900 text-rose-400 p-3 rounded-lg text-xs font-mono flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0"/> {topUpError}
                </div>
              )}

              <div>
                <label className="text-[10px] font-mono text-slate-400 uppercase tracking-widest block mb-1">Select CULT Amount</label>
                <div className="grid grid-cols-4 gap-2 mb-3">
                  {[10, 25, 50, 100].map(amt => (
                    <button key={amt} type="button" onClick={() => setTopUpAmount(amt)} className={`py-2 rounded-lg font-mono text-xs border transition-all ${topUpAmount === amt ? 'bg-amber-500 text-black font-bold border-amber-400' : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'}`}>
                      +{amt} CULT
                    </button>
                  ))}
                </div>

                <input 
                  type="number" 
                  min="1" 
                  value={topUpAmount} 
                  onChange={e => setTopUpAmount(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-full bg-black border border-slate-800 rounded-lg px-4 py-2.5 text-white font-mono text-sm focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 text-center space-y-3">
                <div className="text-xs font-mono text-slate-400">
                  Scan to pay <strong className="text-amber-400 font-bold">₹{inrValue} INR</strong> via UPI
                </div>

                <div className="w-40 h-40 bg-white p-2 mx-auto rounded-lg border-2 border-amber-500/60 shadow-xl flex items-center justify-center">
                  <img src={qrUrl} alt="Prajjwal Maurya UPI QR Code" className="w-full h-full object-contain" />
                </div>

                <div className="text-[11px] font-mono text-slate-400">
                  Recipient: <strong className="text-white">Prajjwal Maurya</strong><br/>
                  <code className="text-amber-400">prajjwal5655@okicici</code>
                </div>
              </div>

              <div>
                <label className="text-[10px] font-mono text-amber-400 uppercase tracking-widest block mb-1">Enter 12-Digit UPI Ref / UTR Number *</label>
                <input 
                  required
                  type="text" 
                  maxLength="12"
                  placeholder="e.g. 423987123901" 
                  value={utrInput} 
                  onChange={e => { setUtrInput(e.target.value.replace(/\D/g, '')); setTopUpError(''); }}
                  className="w-full bg-black border border-amber-500/50 rounded-lg px-4 py-2 text-amber-300 font-mono text-sm tracking-widest focus:border-amber-400 focus:outline-none"
                />
                <span className="text-[9px] text-slate-500 font-mono block mt-1">Must be exactly 12 numeric digits from your GPay / PhonePe / Paytm receipt.</span>
              </div>

              <button type="submit" className="w-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-mono font-bold py-3 rounded-lg text-xs tracking-widest uppercase transition-all">
                Verify UTR & Credit +{topUpAmount} CULT
              </button>
            </form>
          )}
        </div>
      </div>
    );
  };

  const renderUserProfileModal = () => {
    if (!userProfileModal) return null;
    
    const isMe = user?.username === userProfileModal;

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4" onClick={(e) => { if(e.target === e.currentTarget) setUserProfileModal(null); }}>
        <div className="bg-black border border-slate-700 rounded-xl w-full max-w-sm overflow-hidden shadow-2xl">
          <div className="p-6 text-center border-b border-slate-800 relative">
            <button onClick={() => setUserProfileModal(null)} className="absolute top-4 right-4 text-slate-500 hover:text-white"><X className="w-5 h-5"/></button>
            <div className="w-20 h-20 bg-slate-900 rounded-full flex items-center justify-center mx-auto border-2 border-slate-800 mb-4">
              <Terminal className="w-10 h-10 text-slate-500" />
            </div>
            <h2 className="text-xl font-mono font-bold text-white flex items-center justify-center gap-2">
              @{userProfileModal}
            </h2>
          </div>
          
          <div className="p-4 bg-slate-900/50 space-y-3">
            {!isMe && user && (
              <button 
                onClick={() => openPrivateChat(userProfileModal)}
                className="w-full bg-slate-800 hover:bg-slate-700 text-white font-mono py-3 rounded-lg border border-slate-700 transition-colors flex items-center justify-center gap-2"
              >
                <MessageSquare className="w-4 h-4" /> Start Encrypted Chat
              </button>
            )}
            {!user && (
              <p className="text-xs text-center font-mono text-slate-500 p-2">Authenticate to interact with this entity.</p>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderChatInterface = (type) => {
    const isGlobal = type === 'global';
    const chatRoomId = isGlobal ? 'global' : getPrivateChatKey(user?.username, activePrivateChat);
    const messages = isGlobal 
      ? db.globalMessages 
      : (db.privateMessages[chatRoomId] || []);

    const chatTitle = isGlobal ? 'Global Hostel Relay' : `Private Comm: @${activePrivateChat}`;
    
    return (
      <div className="max-w-4xl mx-auto bg-black border border-slate-800 rounded-xl flex flex-col h-[75vh] shadow-2xl relative overflow-hidden">
        <div className="bg-slate-950 border-b border-slate-800 p-4 flex items-center justify-between z-10">
          <div className="flex items-center gap-3">
            {isGlobal ? <Globe className="w-5 h-5 text-cyan-500" /> : <Lock className="w-5 h-5 text-emerald-500" />}
            <div>
              <h3 className="text-white font-mono font-bold tracking-wide">{chatTitle}</h3>
              <p className="text-[10px] text-slate-500 font-mono uppercase tracking-widest flex items-center gap-2">
                {wsConnected ? <span className="text-emerald-400 flex items-center gap-1"><Wifi className="w-3 h-3"/> Connected</span> : <span className="text-rose-400 flex items-center gap-1"><WifiOff className="w-3 h-3"/> Connecting...</span>}
                | AES-256-GCM Encrypted
              </p>
            </div>
          </div>
        </div>

        <div 
          ref={chatScrollRef}
          className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-950 relative"
        >
          {messages.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center text-slate-700 font-mono text-xs uppercase tracking-widest">
              No chat transmissions in room.
            </div>
          )}
          {messages.map((msg, idx) => {
            const isMe = msg.sender === user?.username;
            const cacheKey = `${chatRoomId}_${msg.text}`;
            const plainText = decryptedCache[cacheKey] || msg.text;

            return (
              <div key={idx} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                <div className="max-w-[75%]">
                  {!isMe && (
                    <span 
                      onClick={() => setUserProfileModal(msg.sender)}
                      className="text-[10px] font-mono text-cyan-600 mb-1 block cursor-pointer hover:text-cyan-400 ml-1"
                    >
                      @{msg.sender}
                    </span>
                  )}
                  <div className={`p-3 rounded-2xl text-sm font-mono leading-relaxed ${isMe ? 'bg-cyan-950 text-cyan-50 rounded-tr-sm border border-cyan-900' : 'bg-slate-900 text-slate-200 rounded-tl-sm border border-slate-800'}`}>
                    {plainText}
                  </div>
                  <span className={`text-[9px] font-mono text-slate-600 mt-1 block ${isMe ? 'text-right mr-1' : 'ml-1'}`}>
                    {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="p-3 bg-slate-950 border-t border-slate-800 z-10">
          <form onSubmit={isGlobal ? sendGlobalMessage : sendPrivateMessage} className="flex gap-2">
            <input 
              type="text" 
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Type encrypted message..." 
              className="flex-1 bg-black border border-slate-700 rounded-lg px-4 py-3 text-white focus:border-cyan-500 focus:outline-none font-mono text-sm placeholder:text-slate-700"
            />
            <button 
              type="submit" 
              disabled={!chatInput.trim()}
              className="bg-cyan-950 hover:bg-cyan-900 disabled:opacity-50 disabled:cursor-not-allowed text-cyan-400 border border-cyan-800 p-3 rounded-lg transition-colors flex items-center justify-center"
            >
              <Send className="w-5 h-5" />
            </button>
          </form>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200 font-sans">
      {renderAuthModal()}
      {renderTopUpModal()}
      {renderUserProfileModal()}

      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 toast-enter animate-slide-in-right bg-emerald-950 border border-emerald-800 text-emerald-300 px-4 py-3 rounded-lg font-mono text-sm shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 animate-bounce-subtle" />
          {toastMessage}
        </div>
      )}

      {/* Top Navigation Bar */}
      <nav className="border-b border-slate-800 bg-black sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
            <div className="flex items-center gap-2 text-white font-mono font-bold text-xl tracking-widest cursor-pointer" onClick={() => setActiveView('marketplace')}>
                <Shield className="w-6 h-6 text-cyan-500" />
                <span>NEXUS<span className="text-cyan-500 opacity-70">MARKET</span></span>
            </div>
            
            <div className="hidden md:flex gap-6 font-mono text-sm uppercase tracking-wider">
                <button onClick={() => setActiveView('marketplace')} className={`h-16 px-2 flex items-center transition-colors ${activeView === 'marketplace' ? 'text-cyan-400 border-b-2 border-cyan-400' : 'text-slate-500 hover:text-white'}`}>Market</button>
                <button 
                  onClick={() => user ? setActiveView('global_chat') : setAuthModal('login')} 
                  className={`h-16 px-2 flex items-center gap-2 transition-colors ${activeView === 'global_chat' ? 'text-cyan-400 border-b-2 border-cyan-400' : 'text-slate-500 hover:text-white'}`}
                >
                  <Globe className="w-4 h-4"/> Global Chat
                </button>
                {user && (
                  <button onClick={() => setActiveView('my_orders')} className={`h-16 px-2 flex items-center gap-2 transition-colors ${activeView === 'my_orders' ? 'text-cyan-400 border-b-2 border-cyan-400' : 'text-slate-500 hover:text-white'}`}>
                    <Package className="w-4 h-4"/> Orders
                  </button>
                )}
                {user?.role === 'seller' && (
                  <button onClick={() => setActiveView('dashboard')} className={`h-16 px-2 flex items-center gap-2 transition-colors ${activeView === 'dashboard' ? 'text-emerald-400 border-b-2 border-emerald-400' : 'text-slate-500 hover:text-white'}`}>
                    <Terminal className="w-4 h-4"/> Vendor Console
                  </button>
                )}
            </div>

            <div className="flex items-center gap-4">
              {/* CULT Wallet Widget */}
              {user && (
                <div className="flex items-center bg-slate-900 border border-amber-500/40 rounded-lg px-3 py-1.5 font-mono text-xs gap-2">
                  <Coins className="w-4 h-4 text-amber-400" />
                  <div>
                    <span className="text-amber-400 font-bold">{cultBalance.toFixed(2)} CULT</span>
                    <span className="text-[10px] text-slate-500 block">≈ ₹{(cultBalance * 100).toLocaleString('en-IN')}</span>
                  </div>
                  <button 
                    onClick={() => setTopUpModalOpen(true)}
                    className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[10px] uppercase px-2 py-1 rounded transition-colors ml-1"
                  >
                    + Buy CULT
                  </button>
                </div>
              )}

              <button onClick={() => setActiveView('cart')} className="relative p-2 text-slate-400 hover:text-white transition-colors">
                <ShoppingCart className="w-5 h-5" />
                {cart.length > 0 && (
                  <span className="absolute -top-1 -right-1 bg-cyan-500 text-black font-mono font-bold text-[10px] w-5 h-5 rounded-full flex items-center justify-center">
                    {cart.reduce((a, b) => a + b.qty, 0)}
                  </span>
                )}
              </button>

              {/* Notification Bell */}
              {user && (
                <div className="relative">
                  <button 
                    onClick={() => setNotifCenterOpen(!notifCenterOpen)}
                    className="relative p-2 text-slate-400 hover:text-white transition-colors"
                  >
                    <Bell className="w-5 h-5" />
                    {unreadCount > 0 && (
                      <span className="absolute -top-1 -right-1 bg-rose-500 text-white font-mono font-bold text-[10px] w-5 h-5 rounded-full flex items-center justify-center">
                        {unreadCount > 9 ? '9+' : unreadCount}
                      </span>
                    )}
                  </button>
                  
                  {/* Notification Center Dropdown */}
                  {notifCenterOpen && (
                    <div className="fixed top-16 right-4 z-50 w-96 bg-black border border-slate-800 rounded-xl shadow-2xl animate-slide-down">
                      <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                        <h3 className="font-mono font-bold text-white uppercase tracking-wider flex items-center gap-2">
                          <Bell className="w-5 h-5 text-amber-400" /> Notifications
                        </h3>
                        <button onClick={() => setNotifCenterOpen(false)} className="text-slate-500 hover:text-white"><X className="w-5 h-5"/></button>
                      </div>
                      
                      <div className="max-h-96 overflow-y-auto">
                        {notifications.length === 0 ? (
                          <div className="p-8 text-center text-slate-500 font-mono text-sm">No notifications yet</div>
                        ) : (
                          <div className="divide-y divide-slate-800">
                            {notifications.slice(0, 20).map((notif, idx) => (
                              <div key={notif.id} className={`p-4 hover:bg-slate-900 transition-colors ${!notif.is_read ? 'bg-slate-950' : ''}`}>
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2 mb-1">
                                      <span className="font-mono font-bold text-white text-sm">{notif.title}</span>
                                      {!notif.is_read && (
                                        <span className="w-2 h-2 bg-cyan-400 rounded-full"></span>
                                      )}
                                    </div>
                                    <p className="text-slate-400 font-mono text-xs">{notif.message}</p>
                                    <p className="text-slate-600 font-mono text-[10px] mt-1">{new Date(notif.timestamp).toLocaleString()}</p>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      
                      <div className="p-3 border-t border-slate-800 flex items-center justify-between">
                        <button 
                          onClick={() => {
                            fetch(`${apiBaseUrl}/api/notifications/read-all`, {
                              method: 'POST',
                              headers: { 'Authorization': `Bearer ${user.token}` }
                            });
                            setNotifications(prev => prev.map(n => ({...n, is_read: true})));
                            setUnreadCount(0);
                          }}
                          className="btn-ghost text-xs"
                        >
                          Mark all as read
                        </button>
                        <button 
                          onClick={() => setActiveView('notifications')}
                          className="btn-primary text-xs"
                        >
                          View All
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {user ? (
                <div className="flex items-center gap-4">
                  <div className="text-right hidden sm:block cursor-pointer group" onClick={() => setUserProfileModal(user.username)}>
                    <div className="font-mono font-bold text-white flex items-center gap-1 justify-end group-hover:text-cyan-400 transition-colors">
                      @{user.username}
                    </div>
                    <div className="text-slate-600 font-mono text-[10px] uppercase tracking-widest">{user.role}</div>
                  </div>
                  <button onClick={logout} className="text-[10px] uppercase tracking-widest font-mono text-slate-500 hover:text-rose-400 transition-colors border border-transparent hover:border-rose-900 px-2 py-1 rounded">Logout</button>
                </div>
              ) : (
                <div className="flex gap-3">
                  <button onClick={() => setAuthModal('login')} className="px-4 py-2 font-mono text-xs uppercase tracking-widest text-slate-400 hover:text-white transition-colors">Auth</button>
                  <button onClick={() => setAuthModal('register')} className="bg-cyan-950 hover:bg-cyan-900 text-cyan-400 border border-cyan-800 px-4 py-2 rounded-lg font-mono text-xs uppercase tracking-widest transition-all">Register</button>
                </div>
              )}
            </div>
        </div>
      </nav>

      <main className="max-w-7xl mx-auto px-4 py-8">
        
        {/* Marketplace View */}
        {activeView === 'marketplace' && (
            <div className="space-y-6 animate-fade-in">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between border-b border-slate-800 pb-4 gap-4">
                    <div>
                      <h2 className="text-3xl font-bold text-white tracking-tight font-mono uppercase">Secure Marketplace</h2>
                      <p className="text-slate-500 font-mono text-sm mt-1 uppercase tracking-widest">Hostel network P2P commerce with CULT escrow.</p>
                    </div>
                    <div className="flex items-center gap-2 text-[10px] font-mono text-amber-400 bg-amber-950/20 px-3 py-1.5 rounded border border-amber-900/50 uppercase tracking-widest">
                      <Coins className="w-3.5 h-3.5" /> 1 CULT = $1 USD = ₹100 INR
                    </div>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {items.map((item, index) => (
                        <div key={item.id} className="card p-5 shadow-lg flex flex-col group relative overflow-hidden animate-slide-up stagger-{Math.min(index + 1, 6)}">
                            <div className="absolute top-0 left-0 w-1 h-full bg-slate-800 group-hover:bg-cyan-500 transition-colors duration-300"></div>
                            
                            <div className="flex justify-between items-start mb-4 pl-3">
                              <h3 className="text-lg font-bold text-white leading-tight font-mono">{item.title}</h3>
                            </div>
                            
                            <p className="text-sm text-slate-400 mb-6 flex-1 pl-3 font-mono leading-relaxed line-clamp-2">{item.desc}</p>
                            
                            <div className="flex items-center justify-between mb-6 bg-slate-950 p-3 rounded-lg border border-slate-800 ml-3 transition-colors duration-200 group-hover:border-slate-600">
                                <div className="text-[10px] text-slate-500 font-mono uppercase tracking-widest">
                                  Vendor<br/>
                                  <button onClick={() => setUserProfileModal(item.seller)} className="text-cyan-500 hover:text-cyan-300 transition-colors mt-1 font-bold">
                                    @{item.seller}
                                  </button>
                                </div>
                                <div className="text-right">
                                  <span className="text-[10px] text-slate-500 font-mono uppercase tracking-widest">Cost</span><br/>
                                  <span className="text-lg font-bold text-amber-400 font-mono">{item.price} <span className="text-xs text-amber-500">{item.currency || 'CULT'}</span></span>
                                  <span className="text-[10px] text-slate-500 block font-mono">≈ ₹{(parseFloat(item.price) * 100).toLocaleString('en-IN')}</span>
                                </div>
                            </div>
                            
                            <div className="mt-auto pl-3 grid grid-cols-2 gap-2">
                                <button 
                                    onClick={() => addToCart(item)}
                                    className="btn-ghost flex items-center justify-center gap-1 py-3"
                                >
                                    <ShoppingCart className="w-3.5 h-3.5"/> Cart
                                </button>
                                <button 
                                    onClick={() => {
                                      addToCart(item);
                                      if (!user) {
                                        setAuthModal('login');
                                      } else {
                                        setActiveView('cart');
                                      }
                                    }}
                                    className="btn-warning flex items-center justify-center gap-1 py-3"
                                >
                                    <Lock className="w-3.5 h-3.5"/> Buy Now
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        )}

        {/* Cart View */}
        {activeView === 'cart' && (
          <div className="max-w-3xl mx-auto space-y-6">
            <button onClick={() => setActiveView('marketplace')} className="text-slate-500 hover:text-white font-mono text-xs flex items-center gap-2">
              <ChevronLeft className="w-4 h-4"/> Back to Marketplace
            </button>
            <h2 className="text-2xl font-mono font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <ShoppingCart className="text-cyan-400" /> Shopping Cart
            </h2>

            {cart.length === 0 ? (
              <div className="bg-black border border-slate-800 rounded-xl p-12 text-center space-y-4">
                <ShoppingCart className="w-12 h-12 text-slate-700 mx-auto" />
                <p className="font-mono text-slate-500 text-sm">Your cart is currently empty.</p>
                <button onClick={() => setActiveView('marketplace')} className="bg-cyan-950 text-cyan-400 border border-cyan-800 px-6 py-2 rounded-lg font-mono text-xs uppercase tracking-widest">Browse Marketplace</button>
              </div>
            ) : (
              <div className="bg-black border border-slate-800 rounded-xl p-6 space-y-6">
                <div className="space-y-4 divide-y divide-slate-800">
                  {cart.map(item => (
                    <div key={item.id} className="pt-4 first:pt-0 flex items-center justify-between gap-4">
                      <div>
                        <h4 className="font-mono font-bold text-white">{item.title}</h4>
                        <p className="font-mono text-xs text-slate-500">Vendor: @{item.seller} | {item.price} CULT (≈ ₹{parseFloat(item.price) * 100})</p>
                      </div>
                      <div className="flex items-center gap-4">
                        <div className="flex items-center border border-slate-700 rounded-lg overflow-hidden bg-slate-950 font-mono text-xs">
                          <button onClick={() => updateCartQty(item.id, -1)} className="px-3 py-1 text-slate-400 hover:text-white hover:bg-slate-800">-</button>
                          <span className="px-3 py-1 text-white">{item.qty}</span>
                          <button onClick={() => updateCartQty(item.id, 1)} className="px-3 py-1 text-slate-400 hover:text-white hover:bg-slate-800">+</button>
                        </div>
                        <span className="font-mono text-sm font-bold text-amber-400 w-24 text-right">
                          {(parseFloat(item.price) * item.qty).toFixed(2)} CULT
                        </span>
                        <button onClick={() => removeFromCart(item.id)} className="text-slate-600 hover:text-rose-400"><Trash2 className="w-4 h-4"/></button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="border-t border-slate-800 pt-6 flex justify-between items-center">
                  <div>
                    <span className="text-slate-500 font-mono text-xs uppercase tracking-widest block">Total Escrow Value</span>
                    <span className="text-2xl font-mono font-bold text-amber-400">{cartTotalCULT} CULT</span>
                    <span className="text-xs font-mono text-slate-400 block">≈ ₹{cartTotalINR} INR</span>
                  </div>
                  <button 
                    onClick={() => {
                      if (!user) {
                        setAuthModal('login');
                      } else {
                        setActiveView('checkout_address');
                      }
                    }}
                    className="btn-primary flex items-center gap-2 px-6 py-3"
                  >
                    Proceed to Shipping <ArrowRight className="w-4 h-4"/>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Shipping Address View */}
        {activeView === 'checkout_address' && (
          <div className="max-w-2xl mx-auto space-y-6">
            <button onClick={() => setActiveView('cart')} className="text-slate-500 hover:text-white font-mono text-xs flex items-center gap-2">
              <ChevronLeft className="w-4 h-4"/> Back to Cart
            </button>
            
            <div className="bg-black border border-slate-800 rounded-xl p-6 space-y-6">
              <h3 className="text-lg font-mono font-bold text-white uppercase tracking-wider flex items-center gap-2 border-b border-slate-800 pb-4">
                <MapPin className="text-cyan-400" /> Shipping & Contact Details
              </h3>

              <form onSubmit={handleAddressSubmit} className="space-y-4 animate-fade-in">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="label-text">Full Name *</label>
                    <input required type="text" value={shippingForm.fullName} onChange={e => setShippingForm({...shippingForm, fullName: e.target.value})} placeholder="Hostel Resident Name" className="input-field" />
                  </div>
                  <div>
                    <label className="label-text">Phone Number *</label>
                    <input required type="tel" value={shippingForm.phone} onChange={e => setShippingForm({...shippingForm, phone: e.target.value})} placeholder="+91 9876543210" className="input-field" />
                  </div>
                </div>

                <div>
                  <label className="label-text">Hostel Block & Room / Delivery Address *</label>
                  <input required type="text" value={shippingForm.address} onChange={e => setShippingForm({...shippingForm, address: e.target.value})} placeholder="Room 302, Block B, Hostel Campus" className="input-field" />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="label-text">City / Campus *</label>
                    <input required type="text" value={shippingForm.city} onChange={e => setShippingForm({...shippingForm, city: e.target.value})} placeholder="Greater Noida" className="input-field" />
                  </div>
                  <div>
                    <label className="label-text">Postal Pin Code</label>
                    <input type="text" value={shippingForm.postalCode} onChange={e => setShippingForm({...shippingForm, postalCode: e.target.value})} placeholder="201310" className="input-field" />
                  </div>
                </div>

                <button type="submit" className="btn-primary w-full py-3 mt-4">
                  Continue to Payment Options
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Payment View */}
        {activeView === 'checkout_payment' && (
          <div className="max-w-2xl mx-auto space-y-6">
            <button onClick={() => setActiveView('checkout_address')} className="text-slate-500 hover:text-white font-mono text-xs flex items-center gap-2">
              <ChevronLeft className="w-4 h-4"/> Back to Shipping Address
            </button>

            <div className="bg-black border border-slate-800 rounded-xl p-6 space-y-6">
              <h3 className="text-lg font-mono font-bold text-white uppercase tracking-wider flex items-center gap-2 border-b border-slate-800 pb-4">
                <CreditCard className="text-cyan-400" /> Select Payment Rail
              </h3>

              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-3">
                  <div 
                    onClick={() => setPaymentMethod('cult_wallet')}
                    className={`p-3 border rounded-xl cursor-pointer transition-all flex flex-col items-center gap-1.5 text-center ${paymentMethod === 'cult_wallet' ? 'bg-amber-950/40 border-amber-500' : 'bg-slate-950 border-slate-800 hover:border-slate-700'}`}
                  >
                    <Coins className={`w-5 h-5 ${paymentMethod === 'cult_wallet' ? 'text-amber-400' : 'text-slate-500'}`} />
                    <div>
                      <div className="font-mono text-xs font-bold text-white">CULT Wallet</div>
                      <div className="font-mono text-[9px] text-amber-400">{cultBalance.toFixed(1)} CULT avail.</div>
                    </div>
                  </div>

                  <div 
                    onClick={() => setPaymentMethod('qr_code')}
                    className={`p-3 border rounded-xl cursor-pointer transition-all flex flex-col items-center gap-1.5 text-center ${paymentMethod === 'qr_code' ? 'bg-cyan-950/40 border-cyan-500' : 'bg-slate-950 border-slate-800 hover:border-slate-700'}`}
                  >
                    <QrCode className={`w-5 h-5 ${paymentMethod === 'qr_code' ? 'text-cyan-400' : 'text-slate-500'}`} />
                    <div>
                      <div className="font-mono text-xs font-bold text-white">UPI / GPay</div>
                      <div className="font-mono text-[9px] text-slate-500">Prajjwal Maurya</div>
                    </div>
                  </div>

                  <div 
                    onClick={() => setPaymentMethod('web3')}
                    className={`p-3 border rounded-xl cursor-pointer transition-all flex flex-col items-center gap-1.5 text-center ${paymentMethod === 'web3' ? 'bg-emerald-950/40 border-emerald-500' : 'bg-slate-950 border-slate-800 hover:border-slate-700'}`}
                  >
                    <Wallet className={`w-5 h-5 ${paymentMethod === 'web3' ? 'text-emerald-400' : 'text-slate-500'}`} />
                    <div>
                      <div className="font-mono text-xs font-bold text-white">Web3 Lock</div>
                      <div className="font-mono text-[9px] text-slate-500">MetaMask ETH</div>
                    </div>
                  </div>
                </div>
              </div>

              {paymentMethod === 'cult_wallet' && (
                <div className="bg-amber-950/20 border border-amber-800/50 rounded-xl p-5 text-center space-y-2">
                  <Coins className="w-8 h-8 text-amber-400 mx-auto" />
                  <p className="font-mono text-xs text-slate-300">Deducting <strong className="text-amber-400 font-bold">{cartTotalCULT} CULT</strong> from your CULT Virtual Wallet.</p>
                  <p className="font-mono text-[10px] text-slate-500">Remaining Balance after order: <strong className="text-white">{(cultBalance - parseFloat(cartTotalCULT)).toFixed(2)} CULT</strong></p>
                </div>
              )}

              {paymentMethod === 'qr_code' && (
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-6 text-center space-y-4">
                  <div className="space-y-1">
                    <span className="text-xs font-mono text-slate-400 uppercase tracking-widest block">Scan with Google Pay, PhonePe, or Paytm</span>
                    <strong className="text-white font-mono text-sm block">Prajjwal Maurya</strong>
                    <code className="text-cyan-400 font-mono text-xs block bg-black py-1 px-3 rounded inline-block border border-slate-800">prajjwal5655@okicici</code>
                  </div>

                  <div className="w-48 h-48 bg-white p-3 mx-auto rounded-xl shadow-2xl flex items-center justify-center border-2 border-cyan-500/50">
                    <img 
                      src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=upi://pay?pa=prajjwal5655@okicici%26pn=Prajjwal%20Maurya%26am=${cartTotalINR}%26cu=INR`} 
                      alt="Prajjwal Maurya UPI QR Code"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  
                  <div className="pt-2 border-t border-slate-900">
                    <p className="font-mono text-xs text-slate-400">Total Amount to Pay: <strong className="text-emerald-400 font-bold text-sm">₹{cartTotalINR} INR</strong> ({cartTotalCULT} CULT)</p>
                  </div>
                </div>
              )}

              {paymentMethod === 'web3' && (
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-6 text-center space-y-3">
                  <Wallet className="w-10 h-10 text-emerald-400 mx-auto" />
                  <p className="font-mono text-xs text-slate-400">Smart Contract: <code className="text-emerald-400">0x71C...39A</code></p>
                  <p className="font-mono text-[11px] text-slate-500">Locking {cartTotalCULT} CULT value in decentralized escrow contract.</p>
                </div>
              )}

              <button 
                onClick={processOrderPayment}
                className="btn-success w-full py-3.5 flex items-center justify-center gap-2"
              >
                <Lock className="w-4 h-4"/> Confirm Order & Lock Escrow
              </button>
            </div>
          </div>
        )}

        {/* Order Confirmed Receipt View */}
        {activeView === 'order_confirmed' && lastOrder && lastReceipt && (
          <div className="max-w-2xl mx-auto space-y-6">
            <div className="bg-black border border-slate-800 rounded-xl p-8 space-y-6 shadow-2xl relative overflow-hidden">
              <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-emerald-500 via-cyan-500 to-emerald-500"></div>

              <div className="flex items-center justify-between border-b border-slate-800 pb-6">
                <div>
                  <div className="flex items-center gap-2 text-white font-mono font-bold text-xl tracking-widest">
                    <Shield className="w-6 h-6 text-emerald-400" />
                    <span>NEXUS<span className="text-emerald-400">RECEIPT</span></span>
                  </div>
                  <p className="text-[10px] text-slate-500 font-mono uppercase tracking-widest mt-1">Official Escrow Transaction Record</p>
                </div>
                <div className="text-right font-mono">
                  <span className="bg-emerald-950 text-emerald-400 border border-emerald-800 px-3 py-1 rounded text-xs font-bold uppercase tracking-wider block">
                    {lastReceipt.status}
                  </span>
                  <span className="text-[10px] text-slate-500 block mt-1">{lastReceipt.date}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 font-mono text-xs bg-slate-950 p-4 rounded-xl border border-slate-800">
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase tracking-widest">Receipt Serial</span>
                  <span className="text-cyan-400 font-bold">{lastReceipt.receiptId}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase tracking-widest">Order ID</span>
                  <span className="text-white font-bold">{lastReceipt.orderId}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase tracking-widest">Deliver To</span>
                  <span className="text-white">{lastReceipt.customerName}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase tracking-widest">Payment Rail</span>
                  <span className="text-amber-400">{lastReceipt.paymentMethod}</span>
                </div>
              </div>

              <div className="space-y-3">
                <span className="text-[10px] font-mono text-slate-500 uppercase tracking-widest block">Itemized Purchase Summary</span>
                <div className="bg-slate-950 border border-slate-800 rounded-xl divide-y divide-slate-800 font-mono text-xs">
                  {lastReceipt.items.map((item, i) => (
                    <div key={i} className="p-3 flex justify-between items-center">
                      <div>
                        <span className="text-white font-bold">{item.title}</span>
                        <span className="text-[10px] text-slate-500 block">Vendor: @{item.seller} | Qty: {item.qty}</span>
                      </div>
                      <span className="text-amber-400 font-bold">{item.subtotal} CULT</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="border-t border-slate-800 pt-4 flex justify-between items-center font-mono">
                <div>
                  <span className="text-slate-500 text-xs uppercase tracking-widest block">Total Paid</span>
                  <span className="text-2xl font-bold text-amber-400">{lastReceipt.totalCULT} CULT</span>
                  <span className="text-xs text-slate-400 block">≈ ₹{lastReceipt.totalINR} INR</span>
                </div>

                <div className="flex gap-2">
                  <button 
                    onClick={() => window.print()}
                    className="btn-ghost flex items-center gap-2 px-4 py-2.5"
                  >
                    <Printer className="w-4 h-4"/> Print / PDF
                  </button>
                  <button 
                    onClick={() => setActiveView('marketplace')}
                    className="btn-primary px-4 py-2.5"
                  >
                    Marketplace
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* My Orders History View */}
        {activeView === 'my_orders' && (
          <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">
            <h2 className="text-2xl font-mono font-bold text-white uppercase tracking-wider flex items-center gap-2 border-b border-slate-800 pb-4">
              <Package className="text-cyan-400" /> Order History & Receipts
            </h2>

            {db.orders.length === 0 ? (
              <div className="bg-black border border-slate-800 rounded-xl p-12 text-center text-slate-500 font-mono text-sm">
                No active or past orders found.
              </div>
            ) : (
              <div className="space-y-4">
                {db.orders.map((order, index) => (
                  <div key={order.id} className="card-elevated p-5 space-y-3 font-mono animate-slide-up stagger-{Math.min(index + 1, 6)}">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                      <span className="text-cyan-400 font-bold text-sm">{order.id}</span>
                      <span className={`badge ${getOrderStatusStyle(order.status)}`}>
                        {order.status}
                      </span>
                    </div>
                    <div className="flex flex-wrap justify-between items-center text-xs text-slate-400 gap-4">
                      <span>Total: <strong className="text-amber-400">{order.total} CULT</strong></span>
                      <span>Payment: <strong className="text-white">{order.paymentMethod}</strong></span>
                      <span>{order.timestamp}</span>
                    </div>
                    {order.receipt && (
                      <button 
                        onClick={() => {
                          setLastOrder(order);
                          setLastReceipt(order.receipt);
                          setActiveView('order_confirmed');
                        }}
                        className="btn-ghost text-xs w-full sm:w-auto"
                      >
                        View Receipt
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeView === 'global_chat' && renderChatInterface('global')}
        {activeView === 'private_chat' && renderChatInterface('private')}

        {/* Seller Vendor Console */}
        {activeView === 'dashboard' && user?.role === 'seller' && (
          <div className="space-y-8">
            <div className="border-b border-slate-800 pb-4">
                <h2 className="text-2xl font-bold text-white font-mono uppercase tracking-widest flex items-center gap-3">
                  <Terminal className="w-6 h-6 text-emerald-500" /> Vendor Console
                </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
              {/* New Listing Form */}
              <div className="lg:col-span-1">
                <div className="bg-black border border-slate-800 rounded-xl p-6 relative overflow-hidden sticky top-24">
                  <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-emerald-900 to-emerald-500"></div>
                  <h3 className="text-sm font-mono font-bold text-emerald-500 mb-6 uppercase tracking-widest flex items-center gap-2"><PlusCircle className="w-4 h-4"/> Deploy Listing</h3>
                  
                  <form onSubmit={handleDeployListing} className="space-y-4 animate-fade-in">
                    <input required type="text" value={newProduct.title} onChange={e=>setNewProduct({...newProduct, title: e.target.value})} className="input-field" placeholder="Title..." />
                    <input required type="number" step="1" value={newProduct.price} onChange={e=>setNewProduct({...newProduct, price: e.target.value})} className="input-field" placeholder="Price (CULT)..." />
                    <textarea required value={newProduct.desc} onChange={e=>setNewProduct({...newProduct, desc: e.target.value})} rows="3" className="input-field resize-none" placeholder="Description..."></textarea>
                    <button type="submit" className="btn-success w-full py-3">Publish Product</button>
                  </form>
                </div>
              </div>

              {/* Orders & Listings */}
              <div className="lg:col-span-3 space-y-6">
                {/* My Listings */}
                <div className="bg-black border border-slate-800 rounded-xl p-6">
                  <h3 className="text-sm font-mono font-bold text-emerald-500 mb-4 uppercase tracking-widest flex items-center gap-2"><Package className="w-4 h-4"/> My Listings</h3>
                  {items.filter(item => item.seller === user.username).length === 0 ? (
                    <div className="text-center py-8 text-slate-500 font-mono text-sm">No listings yet. Create your first listing!</div>
                  ) : (
                    <div className="space-y-3">
                      {items.filter(item => item.seller === user.username).map(item => (
                        <div key={item.id} className="bg-slate-950 border border-slate-800 rounded-lg p-4 flex items-center justify-between hover:border-slate-600 transition-colors">
                          <div>
                            <h4 className="font-bold text-white font-mono">{item.title}</h4>
                            <p className="text-xs text-amber-400 font-mono mt-1">{item.price} CULT (≈ ₹{parseFloat(item.price) * 100})</p>
                            <p className="text-xs text-slate-500 font-mono mt-1 line-clamp-1">{item.desc}</p>
                          </div>
                          <span className="text-[10px] font-mono text-emerald-500 bg-emerald-950/30 px-3 py-1 rounded border border-emerald-900 uppercase tracking-widest">{item.state}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Order Management */}
                <div className="bg-black border border-slate-800 rounded-xl p-6">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-sm font-mono font-bold text-cyan-500 uppercase tracking-widest flex items-center gap-2"><ClipboardList className="w-4 h-4"/> Order Management</h3>
                    <button onClick={fetchSellerOrders} className="text-xs font-mono text-cyan-400 hover:text-cyan-300 flex items-center gap-1"><RotateCcw className="w-3.5 h-3.5"/> Refresh</button>
                  </div>
                  {sellerOrders.length === 0 ? (
                    <div className="text-center py-8 text-slate-500 font-mono text-sm">No orders received yet.</div>
                  ) : (
                    <div className="space-y-4">
                      {sellerOrders.map(order => (
                        <div key={order.id} className="bg-slate-950 border border-slate-800 rounded-lg p-5 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-cyan-400 font-mono font-bold text-sm">{order.id}</span>
                            <span className={`text-xs font-mono px-2.5 py-1 rounded border uppercase tracking-widest ${getOrderStatusStyle(order.status)}`}>
                              {order.status}
                            </span>
                            <span className="text-xs text-amber-400 font-mono">Total: {order.total} CULT</span>
                            <span className="text-xs text-slate-500 font-mono">{order.timestamp}</span>
                          </div>
                          
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono text-slate-400">
                            <div>
                              <span className="text-slate-600">Buyer:</span>
                              <span className="text-white ml-1">@{order.username}</span>
                            </div>
                            <div>
                              <span className="text-slate-600">Payment:</span>
                              <span className="text-white ml-1">{order.paymentMethod}</span>
                            </div>
                          </div>

                          <div className="border-t border-slate-800 pt-3 space-y-2">
                            <span className="text-[10px] font-mono text-slate-500 uppercase tracking-widest block">Items in this order:</span>
                            <div className="space-y-1">
                              {order.items.map((item, idx) => (
                                <div key={idx} className="flex justify-between items-center text-sm bg-black p-2 rounded border border-slate-800">
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-white">{item.title}</span>
                                    <span className="text-amber-400">×{item.qty}</span>
                                    {item.seller === user.username && (
                                      <span className="text-[10px] font-mono text-emerald-500 bg-emerald-950/30 px-2 py-0.5 rounded border border-emerald-900">Yours</span>
                                    )}
                                  </div>
                                  <span className="text-amber-400 font-bold">{(parseFloat(item.price) * item.qty).toFixed(2)} CULT</span>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Shipping Actions for seller's items */}
                          {order.items.some(item => item.seller === user.username) && (
                            <div className="border-t border-slate-800 pt-4 space-y-3">
                              <span className="text-[10px] font-mono text-slate-500 uppercase tracking-widest block">Shipment Actions:</span>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <input
                                  type="text"
                                  placeholder="Tracking Number"
                                  value={shipTracking[order.id] || ''}
                                  onChange={e => setShipTracking({...shipTracking, [order.id]: e.target.value})}
                                  className="input-field text-xs py-2"
                                />
                                <input
                                  type="text"
                                  placeholder="Carrier (e.g., BlueDart, DTDC)"
                                  value={shipCarrier[order.id] || ''}
                                  onChange={e => setShipCarrier({...shipCarrier, [order.id]: e.target.value})}
                                  className="input-field text-xs py-2"
                                />
                                <input
                                  type="date"
                                  value={shipEstimated[order.id] || ''}
                                  onChange={e => setShipEstimated({...shipEstimated, [order.id]: e.target.value})}
                                  className="input-field text-xs py-2"
                                />
                              </div>
                              <button
                                onClick={() => shipOrder(order.id, shipTracking[order.id], shipCarrier[order.id], shipEstimated[order.id])}
                                disabled={!shipTracking[order.id] || !shipCarrier[order.id] || shippingOrderId === order.id}
                                className="btn-primary w-full sm:w-auto py-2.5 flex items-center justify-center gap-2"
                              >
                                {shippingOrderId === order.id ? (
                                  <>
                                    <Loader2 className="w-4 h-4 animate-spin"/> Shipping...
                                  </>
                                ) : (
                                  <>
                                    <Truck className="w-4 h-4"/> Ship Order
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Delivery Tracking */}
                <div className="bg-black border border-slate-800 rounded-xl p-6">
                  <h3 className="text-sm font-mono font-bold text-amber-500 mb-4 uppercase tracking-widest flex items-center gap-2"><Truck className="w-4 h-4"/> Delivery Tracking</h3>
                  {deliveries.length === 0 ? (
                    <div className="text-center py-8 text-slate-500 font-mono text-sm">No deliveries to track.</div>
                  ) : (
                    <div className="space-y-3">
                      {deliveries.map(delivery => (
                        <div key={delivery.id} className="bg-slate-950 border border-slate-800 rounded-lg p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-amber-400 font-mono font-bold text-sm">{delivery.id}</span>
                            <span className={`text-xs font-mono px-2.5 py-1 rounded border uppercase tracking-widest ${getDeliveryStatusStyle(delivery.status)}`}>
                              {delivery.status.replace('_', ' ').toUpperCase()}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs font-mono text-slate-400">
                            <div><span className="text-slate-600">Order:</span> <span className="text-white ml-1">{delivery.order_id}</span></div>
                            <div><span className="text-slate-600">Buyer:</span> <span className="text-white ml-1">@{delivery.buyer}</span></div>
                            <div><span className="text-slate-600">Carrier:</span> <span className="text-white ml-1">{delivery.carrier || 'N/A'}</span></div>
                            <div><span className="text-slate-600">Tracking:</span> <span className="text-white ml-1 font-mono">{delivery.tracking_number || 'N/A'}</span></div>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs font-mono text-slate-400 pt-2 border-t border-slate-800">
                            <div><span className="text-slate-600">Shipped:</span> <span className="text-white ml-1">{delivery.shipped_at || 'N/A'}</span></div>
                            <div><span className="text-slate-600">Est. Delivery:</span> <span className="text-white ml-1">{delivery.estimated_delivery || 'N/A'}</span></div>
                            <div><span className="text-slate-600">Delivered:</span> <span className="text-white ml-1">{delivery.delivered_at || 'N/A'}</span></div>
                            <div><span className="text-slate-600">Updated:</span> <span className="text-white ml-1">{delivery.updated_at}</span></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Notifications View */}
        {activeView === 'notifications' && (
          <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <h2 className="text-2xl font-mono font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <Bell className="text-amber-400" /> Notification Center
              </h2>
              <div className="flex items-center gap-4">
                <button onClick={() => setActiveView('marketplace')} className="btn-ghost text-xs">Back</button>
              </div>
            </div>

            <div className="bg-black border border-slate-800 rounded-xl p-6 mb-6">
              <h3 className="text-sm font-mono font-bold text-cyan-500 mb-4 uppercase tracking-widest flex items-center gap-2">
                <Shield className="w-4 h-4"/> Notification Preferences
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { key: 'push_enabled', label: 'Push Notifications', desc: 'Real-time browser notifications' },
                  { key: 'order_updates', label: 'Order Updates', desc: 'New orders, confirmations, status changes' },
                  { key: 'delivery_updates', label: 'Delivery Tracking', desc: 'Shipped, out for delivery, delivered' },
                  { key: 'payment_updates', label: 'Payment Alerts', desc: 'Payments received, top-ups, refunds' },
                  { key: 'chat_messages', label: 'Chat Messages', desc: 'Private and group messages' },
                  { key: 'marketing', label: 'Marketing', desc: 'Promotions and announcements' }
                ].map(pref => (
                  <label key={pref.key} className="flex items-center gap-3 cursor-pointer p-3 bg-slate-950 rounded-lg border border-slate-800 hover:border-slate-600 transition-colors">
                    <input
                      type="checkbox"
                      checked={notifPreferences[pref.key]}
                      onChange={e => updateNotificationPreferences({...notifPreferences, [pref.key]: e.target.checked})}
                      className="w-4 h-4 text-cyan-500 border-slate-600 rounded focus:ring-cyan-500"
                    />
                    <div>
                      <span className="font-mono text-sm text-white">{pref.label}</span>
                      <p className="text-[10px] text-slate-500 font-mono">{pref.desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            <div className="bg-black border border-slate-800 rounded-xl">
              <div className="p-4 border-b border-slate-800">
                <span className="text-sm font-mono text-slate-400">{notifications.length} total notifications</span>
              </div>
              {notifications.length === 0 ? (
                <div className="p-12 text-center text-slate-500 font-mono">
                  <Bell className="w-12 h-12 mx-auto text-slate-700 mb-4" />
                  <p>No notifications yet</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-800">
                  {notifications.map((notif, idx) => (
                    <div key={notif.id} className={`p-4 hover:bg-slate-900 transition-colors ${!notif.is_read ? 'bg-slate-950' : ''}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="font-mono font-bold text-white text-sm">{notif.title}</span>
                            {!notif.is_read && (
                              <span className="w-2 h-2 bg-cyan-400 rounded-full"></span>
                            )}
                            <span className={`badge ${getNotificationTypeStyle(notif.type)} text-[9px]`}>
                              {notif.type}
                            </span>
                          </div>
                          <p className="text-slate-400 font-mono text-xs">{notif.message}</p>
                          {notif.data && (
                            <pre className="text-[10px] text-slate-600 font-mono mt-2 bg-black p-2 rounded border border-slate-800 overflow-x-auto">
                              {JSON.stringify(notif.data, null, 2)}
                            </pre>
                          )}
                          <p className="text-slate-600 font-mono text-[10px] mt-1">{new Date(notif.timestamp).toLocaleString()}</p>
                        </div>
                        {!notif.is_read && (
                          <button 
                            onClick={() => markNotificationRead(notif.id)}
                            className="btn-ghost text-xs shrink-0"
                          >
                            Mark Read
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}