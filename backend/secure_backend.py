import os
import json
import sqlite3
import uvicorn
import bcrypt
import jwt
import time
import re
import uuid
import html
import hashlib
from datetime import datetime, timedelta
from collections import defaultdict
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, Depends, Query, Header, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, validator
from typing import Dict, List, Optional, Any

app = FastAPI(title="Nexus Secure Marketplace & CULT Relay API")

# Security: Trusted Host Middleware
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=["localhost", "127.0.0.1", "*.vercel.app", "*.onrender.com", "*.ngrok-free.app"]
)

# Security: CORS with restricted origins in production
ALLOWED_ORIGINS = os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Requested-With"],
    expose_headers=["X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset"],
)

# Security: Rate Limiting
RATE_LIMIT_REQUESTS = 100
RATE_LIMIT_WINDOW = 60  # seconds
rate_limit_store: Dict[str, List[float]] = defaultdict(list)

@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next):
    client_ip = request.client.host
    now = time.time()
    
    # Clean old entries
    rate_limit_store[client_ip] = [t for t in rate_limit_store[client_ip] if now - t < RATE_LIMIT_WINDOW]
    
    if len(rate_limit_store[client_ip]) >= RATE_LIMIT_REQUESTS:
        return JSONResponse(
            status_code=429,
            content={"detail": "Rate limit exceeded. Please slow down."},
            headers={
                "X-RateLimit-Limit": str(RATE_LIMIT_REQUESTS),
                "X-RateLimit-Remaining": "0",
                "X-RateLimit-Reset": str(int(now + RATE_LIMIT_WINDOW)),
                "Retry-After": str(RATE_LIMIT_WINDOW)
            }
        )
    
    rate_limit_store[client_ip].append(now)
    
    response = await call_next(request)
    
    # Add rate limit headers
    response.headers["X-RateLimit-Limit"] = str(RATE_LIMIT_REQUESTS)
    response.headers["X-RateLimit-Remaining"] = str(RATE_LIMIT_REQUESTS - len(rate_limit_store[client_ip]))
    response.headers["X-RateLimit-Reset"] = str(int(now + RATE_LIMIT_WINDOW))
    
    return response

# Security: Security Headers Middleware
@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    
    # Content Security Policy
    csp = (
        "default-src 'self'; "
        "script-src 'self' 'unsafe-inline' https://api.qrserver.com; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: https: blob:; "
        "font-src 'self' data:; "
        "connect-src 'self' wss: ws: https: http:; "
        "frame-ancestors 'none'; "
        "base-uri 'self'; "
        "form-action 'self'"
    )
    response.headers["Content-Security-Policy"] = csp
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    
    # HSTS for production
    if request.url.scheme == "https":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains; preload"
    
    return response

# Security: Request size limit
@app.middleware("http")
async def request_size_limit_middleware(request: Request, call_next):
    content_length = request.headers.get("content-length")
    if content_length and int(content_length) > 1024 * 1024:  # 1MB limit
        return JSONResponse(
            status_code=413,
            content={"detail": "Request entity too large. Maximum size is 1MB."}
        )
    return await call_next(request)

DB_FILE = "marketplace.db"
JWT_SECRET = os.getenv("JWT_SECRET", "NEXUS_JWT_SUPER_SECRET_KEY_HOSTEL_2026_SECURITY_TOKEN")
JWT_ALGORITHM = "HS256"
JWT_EXPIRATION_HOURS = 24

LOGIN_ATTEMPTS: Dict[str, List[float]] = {}

# Input sanitization
def sanitize_input(text: str, max_length: int = 1000) -> str:
    """Sanitize user input to prevent XSS and injection attacks."""
    if not text:
        return ""
    # Remove null bytes
    text = text.replace('\x00', '')
    # HTML escape
    text = html.escape(text)
    # Limit length
    return text[:max_length]

def sanitize_sql_input(text: str) -> str:
    """Additional SQL injection prevention (though parameterized queries are used)."""
    if not text:
        return ""
    # Remove potential SQL injection patterns
    dangerous = ['--', ';', '/*', '*/', 'xp_', 'sp_', 'DROP', 'DELETE', 'UPDATE', 'INSERT', 'UNION', 'SELECT']
    for d in dangerous:
        text = text.replace(d, '')
    return text

def validate_utf8(text: str) -> bool:
    """Validate UTF-8 encoding."""
    try:
        text.encode('utf-8').decode('utf-8')
        return True
    except UnicodeError:
        return False

# Audit logging
async def log_audit(username: Optional[str], action: str, request: Request, details: str = ""):
    """Log security-relevant actions to audit log."""
    try:
        client_ip = request.client.host if request.client else "unknown"
        user_agent = request.headers.get("user-agent", "unknown")[:500]
        conn = sqlite3.connect(DB_FILE)
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO audit_log (username, action, ip_address, user_agent, details, timestamp) VALUES (?, ?, ?, ?, ?, ?)",
            (username, action, client_ip, user_agent, details, datetime.utcnow().isoformat())
        )
        conn.commit()
        conn.close()
    except Exception:
        pass  # Don't fail the request if audit logging fails

def hash_password(password: str) -> str:
    pwd_bytes = password.encode('utf-8')[:72]
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(pwd_bytes, salt).decode('utf-8')

def verify_password(plain_password: str, hashed_password: str) -> bool:
    pwd_bytes = plain_password.encode('utf-8')[:72]
    hashed_bytes = hashed_password.encode('utf-8')
    try:
        return bcrypt.checkpw(pwd_bytes, hashed_bytes)
    except Exception:
        return False

def create_access_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + timedelta(hours=JWT_EXPIRATION_HOURS)
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, JWT_SECRET, algorithm=JWT_ALGORITHM)

def verify_jwt_token(token: str) -> dict:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return payload
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token has expired. Please re-authenticate.")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid security token.")

def init_db():
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    
    # Users table (initial cult_balance DEFAULT 0.0)
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS users (
            username TEXT PRIMARY KEY,
            email TEXT,
            hashed_password TEXT NOT NULL,
            role TEXT NOT NULL,
            cult_balance REAL DEFAULT 0.0
        )
    ''')
    
    # Marketplace items table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            price TEXT NOT NULL,
            currency TEXT DEFAULT 'CULT',
            seller TEXT NOT NULL,
            state TEXT DEFAULT 'Available',
            desc TEXT
        )
    ''')
    
    # Chat history table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            room_id TEXT NOT NULL,
            sender TEXT NOT NULL,
            text TEXT NOT NULL,
            timestamp TEXT NOT NULL
        )
    ''')

    # Groups table for group chat
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS groups (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            creator TEXT NOT NULL,
            description TEXT,
            created_at TEXT NOT NULL
        )
    ''')

    # Group members table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS group_members (
            group_id TEXT NOT NULL,
            username TEXT NOT NULL,
            role TEXT DEFAULT 'member',
            joined_at TEXT NOT NULL,
            PRIMARY KEY (group_id, username)
        )
    ''')

    # Group messages table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS group_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            group_id TEXT NOT NULL,
            sender TEXT NOT NULL,
            text TEXT NOT NULL,
            timestamp TEXT NOT NULL
        )
    ''')
    
    # Notifications table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            type TEXT NOT NULL,
            title TEXT NOT NULL,
            message TEXT NOT NULL,
            data_json TEXT,
            is_read INTEGER DEFAULT 0,
            timestamp TEXT NOT NULL
        )
    ''')
    
    # Delivery tracking table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS deliveries (
            id TEXT PRIMARY KEY,
            order_id TEXT NOT NULL,
            seller TEXT NOT NULL,
            buyer TEXT NOT NULL,
            status TEXT NOT NULL,
            tracking_number TEXT,
            carrier TEXT,
            shipped_at TEXT,
            estimated_delivery TEXT,
            delivered_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    ''')

    # Orders table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS orders (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            items_json TEXT NOT NULL,
            total TEXT NOT NULL,
            shipping_json TEXT NOT NULL,
            payment_method TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            status TEXT NOT NULL,
            receipt_json TEXT
        )
    ''')

    # UTR verification & transaction table (prevents duplicate UTR replay attacks)
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS utr_transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            utr_ref TEXT UNIQUE NOT NULL,
            username TEXT NOT NULL,
            cult_amount REAL NOT NULL,
            inr_amount REAL NOT NULL,
            timestamp TEXT NOT NULL,
            status TEXT NOT NULL
        )
    ''')
    
    # Security: Audit log table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS audit_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT,
            action TEXT NOT NULL,
            ip_address TEXT,
            user_agent TEXT,
            details TEXT,
            timestamp TEXT NOT NULL
        )
    ''')

    # Notification preferences table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS notification_preferences (
            username TEXT PRIMARY KEY,
            email_enabled INTEGER DEFAULT 0,
            push_enabled INTEGER DEFAULT 1,
            order_updates INTEGER DEFAULT 1,
            delivery_updates INTEGER DEFAULT 1,
            payment_updates INTEGER DEFAULT 1,
            chat_messages INTEGER DEFAULT 1,
            marketing INTEGER DEFAULT 0,
            updated_at TEXT NOT NULL
        )
    ''')

    # Seed default marketplace items if database is empty
    cursor.execute("SELECT COUNT(*) FROM items")
    if cursor.fetchone()[0] == 0:
        seed_items = [
            ("Zero-Log Encrypted Router", "50", "CULT", "SecureTech", "Available", "Hardware firewall router pre-configured with zero-log VPN protocol."),
            ("Anonymous Node Config Script", "15", "CULT", "NetNinja", "Available", "Self-hosted encrypted relay server configuration scripts with automatic kill-switch."),
            ("Hardware Crypto Cold Wallet", "25", "CULT", "CryptoVault", "Available", "Tamper-proof physical hardware wallet for offline private key storage.")
        ]
        cursor.executemany("INSERT INTO items (title, price, currency, seller, state, desc) VALUES (?, ?, ?, ?, ?, ?)", seed_items)
        
    conn.commit()
    conn.close()

init_db()

# Validation helpers
def validate_username(v: str) -> str:
    if not re.match(r'^[a-zA-Z0-9_-]{3,30}$', v):
        raise ValueError('Username must be 3-30 characters, alphanumeric, underscore, or hyphen only')
    return sanitize_input(v, 30)

def validate_email(v: str) -> str:
    if not re.match(r'^[^@]+@[^@]+\.[^@]+$', v):
        raise ValueError('Invalid email format')
    return sanitize_input(v, 254)

def validate_password(v: str) -> str:
    if len(v) < 8:
        raise ValueError('Password must be at least 8 characters')
    if len(v) > 128:
        raise ValueError('Password too long')
    if not re.search(r'[A-Z]', v):
        raise ValueError('Password must contain at least one uppercase letter')
    if not re.search(r'[a-z]', v):
        raise ValueError('Password must contain at least one lowercase letter')
    if not re.search(r'\d', v):
        raise ValueError('Password must contain at least one number')
    if not re.search(r'[!@#$%^&*(),.?":{}|<>]', v):
        raise ValueError('Password must contain at least one special character')
    return v

def validate_price(v: str) -> str:
    try:
        price = float(v)
        if price <= 0:
            raise ValueError('Price must be positive')
        if price > 1000000:
            raise ValueError('Price too high')
        return str(price)
    except ValueError as e:
        if 'Price must be positive' in str(e) or 'Price too high' in str(e):
            raise
        raise ValueError('Invalid price format')

def validate_utr(v: str) -> str:
    clean = v.strip()
    if not re.match(r'^\d{12}$', clean):
        raise ValueError('UTR must be exactly 12 digits')
    return clean

def validate_sanitized_text(v: str, max_len: int = 1000) -> str:
    if not validate_utf8(v):
        raise ValueError('Invalid text encoding')
    return sanitize_input(v, max_len)

class ItemModel(BaseModel):
    id: Optional[int] = None
    title: str
    price: str
    currency: str = "CULT"
    seller: str
    state: str = "Available"
    desc: str
    
    @validator('title')
    def validate_title(cls, v):
        return validate_sanitized_text(v, 200)
    
    @validator('price')
    def validate_price_field(cls, v):
        return validate_price(v)
    
    @validator('desc')
    def validate_desc(cls, v):
        return validate_sanitized_text(v, 2000)
    
    @validator('currency')
    def validate_currency(cls, v):
        allowed = ['CULT', 'USD', 'INR', 'ETH']
        if v not in allowed:
            raise ValueError(f'Currency must be one of: {allowed}')
        return v

class AuthRegisterRequest(BaseModel):
    username: str
    email: str
    password: str
    role: str = "buyer"
    
    @validator('username')
    def validate_username_field(cls, v):
        return validate_username(v)
    
    @validator('email')
    def validate_email_field(cls, v):
        return validate_email(v)
    
    @validator('password')
    def validate_password_field(cls, v):
        return validate_password(v)
    
    @validator('role')
    def validate_role(cls, v):
        if v not in ['buyer', 'seller']:
            raise ValueError('Role must be buyer or seller')
        return v

class AuthLoginRequest(BaseModel):
    username: str
    password: str
    
    @validator('username')
    def validate_username_field(cls, v):
        return sanitize_input(v, 30)
    
    @validator('password')
    def validate_password_field(cls, v):
        if len(v) > 128:
            raise ValueError('Password too long')
        return v

class TopUpRequest(BaseModel):
    username: str
    amount: float
    utr_ref: str
    
    @validator('username')
    def validate_username_field(cls, v):
        return sanitize_input(v, 30)
    
    @validator('amount')
    def validate_amount(cls, v):
        if v <= 0:
            raise ValueError('Amount must be positive')
        if v > 10000:
            raise ValueError('Amount too high')
        return v
    
    @validator('utr_ref')
    def validate_utr_field(cls, v):
        return validate_utr(v)

class OrderModel(BaseModel):
    id: str
    username: str
    items: List[dict]
    total: str
    shipping: dict
    paymentMethod: str
    timestamp: str
    status: str
    receipt: Optional[dict] = None
    
    @validator('id')
    def validate_order_id(cls, v):
        return sanitize_input(v, 50)
    
    @validator('username')
    def validate_username_field(cls, v):
        return sanitize_input(v, 30)
    
    @validator('total')
    def validate_total(cls, v):
        return validate_price(v)
    
    @validator('paymentMethod')
    def validate_payment_method(cls, v):
        allowed = ['cult_wallet', 'qr_code', 'web3']
        if v not in allowed:
            raise ValueError(f'Payment method must be one of: {allowed}')
        return v

class GroupCreateRequest(BaseModel):
    name: str
    description: str = ""
    members: List[str] = []
    
    @validator('name')
    def validate_name(cls, v):
        return validate_sanitized_text(v, 100)
    
    @validator('description')
    def validate_description(cls, v):
        return validate_sanitized_text(v, 500)
    
    @validator('members')
    def validate_members(cls, v):
        return [sanitize_input(m, 30) for m in v[:50]]  # Max 50 members

class GroupMessageModel(BaseModel):
    group_id: str
    text: str
    
    @validator('group_id')
    def validate_group_id(cls, v):
        return sanitize_input(v, 50)
    
    @validator('text')
    def validate_text(cls, v):
        return validate_sanitized_text(v, 2000)

class DeliveryUpdateModel(BaseModel):
    delivery_id: str
    status: str
    tracking_number: Optional[str] = None
    carrier: Optional[str] = None
    estimated_delivery: Optional[str] = None
    
    @validator('delivery_id')
    def validate_delivery_id(cls, v):
        return sanitize_input(v, 50)
    
    @validator('status')
    def validate_status(cls, v):
        allowed = ['ready_for_shipment', 'shipped', 'out_for_delivery', 'delivered', 'confirmed']
        if v not in allowed:
            raise ValueError(f'Status must be one of: {allowed}')
        return v
    
    @validator('tracking_number')
    def validate_tracking(cls, v):
        if v:
            return sanitize_input(v, 100)
        return v
    
    @validator('carrier')
    def validate_carrier(cls, v):
        if v:
            return sanitize_input(v, 100)
        return v

class NotificationModel(BaseModel):
    id: int
    username: str
    type: str
    title: str
    message: str
    data: Optional[dict] = None
    is_read: bool
    timestamp: str

class OrderStatusUpdateModel(BaseModel):
    order_id: str
    status: str
    delivery_data: Optional[dict] = None

class ConnectionManager:
    def __init__(self):
        self.active_connections: Dict[str, List[WebSocket]] = {}
        self.group_connections: Dict[str, List[WebSocket]] = {}
        self.user_connections: Dict[str, List[WebSocket]] = {}

    async def connect(self, websocket: WebSocket, room_id: str):
        await websocket.accept()
        if room_id not in self.active_connections:
            self.active_connections[room_id] = []
        self.active_connections[room_id].append(websocket)

    def disconnect(self, websocket: WebSocket, room_id: str):
        if room_id in self.active_connections:
            if websocket in self.active_connections[room_id]:
                self.active_connections[room_id].remove(websocket)

    async def connect_group(self, websocket: WebSocket, group_id: str):
        await websocket.accept()
        if group_id not in self.group_connections:
            self.group_connections[group_id] = []
        self.group_connections[group_id].append(websocket)

    def disconnect_group(self, websocket: WebSocket, group_id: str):
        if group_id in self.group_connections:
            if websocket in self.group_connections[group_id]:
                self.group_connections[group_id].remove(websocket)

    async def connect_user(self, websocket: WebSocket, username: str):
        await websocket.accept()
        if username not in self.user_connections:
            self.user_connections[username] = []
        self.user_connections[username].append(websocket)

    def disconnect_user(self, websocket: WebSocket, username: str):
        if username in self.user_connections:
            if websocket in self.user_connections[username]:
                self.user_connections[username].remove(websocket)

    async def broadcast(self, message: dict, room_id: str):
        conn = sqlite3.connect(DB_FILE)
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO messages (room_id, sender, text, timestamp) VALUES (?, ?, ?, ?)",
            (room_id, message.get("sender", "System"), message.get("text", ""), message.get("timestamp", ""))
        )
        conn.commit()
        conn.close()

        if room_id in self.active_connections:
            message_str = json.dumps(message)
            for connection in self.active_connections[room_id]:
                try:
                    await connection.send_text(message_str)
                except Exception:
                    pass

    async def broadcast_group(self, message: dict, group_id: str):
        conn = sqlite3.connect(DB_FILE)
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO group_messages (group_id, sender, text, timestamp) VALUES (?, ?, ?, ?)",
            (group_id, message.get("sender", "System"), message.get("text", ""), message.get("timestamp", ""))
        )
        conn.commit()
        conn.close()

        if group_id in self.group_connections:
            message_str = json.dumps(message)
            for connection in self.group_connections[group_id]:
                try:
                    await connection.send_text(message_str)
                except Exception:
                    pass

    async def send_notification(self, username: str, notification: dict):
        if username in self.user_connections:
            message_str = json.dumps({"type": "notification", "data": notification})
            for connection in self.user_connections[username]:
                try:
                    await connection.send_text(message_str)
                except Exception:
                    pass

manager = ConnectionManager()

@app.get("/")
async def root():
    return {"status": "online", "system": "Nexus Secure Marketplace & CULT Relay API"}

@app.get("/api/items")
async def get_items():
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT id, title, price, currency, seller, state, desc FROM items ORDER BY id DESC")
    rows = cursor.fetchall()
    conn.close()
    
    items = []
    for r in rows:
        items.append({
            "id": r[0],
            "title": r[1],
            "price": r[2],
            "currency": r[3],
            "seller": r[4],
            "state": r[5],
            "desc": r[6]
        })
    return items

@app.post("/api/items")
async def create_item(item: ItemModel, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute(
        "INSERT INTO items (title, price, currency, seller, state, desc) VALUES (?, ?, ?, ?, ?, ?)",
        (item.title, item.price, item.currency, user_payload["username"], item.state, item.desc)
    )
    new_id = cursor.lastrowid
    conn.commit()
    conn.close()
    
    res = item.dict()
    res["id"] = new_id
    res["seller"] = user_payload["username"]
    return res

@app.post("/api/auth/register")
async def register(req: AuthRegisterRequest, request: Request):
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT username FROM users WHERE username = ?", (req.username,))
    if cursor.fetchone():
        conn.close()
        await log_audit(req.username, "REGISTER_FAILED_DUPLICATE", request, f"Username: {req.username}")
        raise HTTPException(status_code=400, detail="Username already exists in registry.")
    
    hashed_pw = hash_password(req.password)
    initial_balance = 0.0  # User starts with 0 CULT coins
    cursor.execute(
        "INSERT INTO users (username, email, hashed_password, role, cult_balance) VALUES (?, ?, ?, ?, ?)",
        (req.username, req.email, hashed_pw, req.role, initial_balance)
    )
    conn.commit()
    conn.close()
    
    await log_audit(req.username, "REGISTER_SUCCESS", request, f"Role: {req.role}")
    
    token = create_access_token({"username": req.username, "role": req.role, "email": req.email})
    return {
        "status": "success",
        "username": req.username,
        "role": req.role,
        "token": token,
        "cultBalance": initial_balance
    }

@app.post("/api/auth/login")
async def login(req: AuthLoginRequest, request: Request):
    now = time.time()
    user_attempts = [t for t in LOGIN_ATTEMPTS.get(req.username, []) if now - t < 60]
    if len(user_attempts) >= 5:
        await log_audit(req.username, "LOGIN_FAILED_RATE_LIMIT", request, "Too many attempts")
        raise HTTPException(status_code=429, detail="Too many failed login attempts. Please wait 60 seconds.")
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT username, email, hashed_password, role, cult_balance FROM users WHERE username = ?", (req.username,))
    user_row = cursor.fetchone()
    conn.close()
    
    if not user_row or not verify_password(req.password, user_row[2]):
        user_attempts.append(now)
        LOGIN_ATTEMPTS[req.username] = user_attempts
        await log_audit(req.username, "LOGIN_FAILED_INVALID_CREDENTIALS", request, "Invalid password")
        raise HTTPException(status_code=401, detail="Invalid alias or passphrase.")
    
    LOGIN_ATTEMPTS[req.username] = []
    token = create_access_token({"username": user_row[0], "role": user_row[3], "email": user_row[1]})
    
    await log_audit(user_row[0], "LOGIN_SUCCESS", request, f"Role: {user_row[3]}")
    
    return {
        "status": "success",
        "username": user_row[0],
        "email": user_row[1],
        "role": user_row[3],
        "token": token,
        "cultBalance": user_row[4] if len(user_row) > 4 and user_row[4] is not None else 0.0
    }

@app.get("/api/wallet/{username}")
async def get_wallet_balance(username: str, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    verify_jwt_token(token)
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT cult_balance FROM users WHERE username = ?", (username,))
    row = cursor.fetchone()
    conn.close()
    
    balance = row[0] if row and row[0] is not None else 0.0
    return {"username": username, "cultBalance": balance}

@app.post("/api/wallet/topup")
async def topup_cult_wallet(req: TopUpRequest, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    if user_payload["username"] != req.username:
        raise HTTPException(status_code=403, detail="Unauthorized wallet modification.")

    # Validate UTR format (Must be exactly 12 numeric digits for standard Indian UPI transactions)
    clean_utr = req.utr_ref.strip()
    if not re.match(r"^\d{12}$", clean_utr):
        raise HTTPException(
            status_code=400, 
            detail="Invalid UTR Reference Number. UPI UTR / RRN must be exactly a 12-digit numeric code from your UPI payment receipt."
        )

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()

    # Check if UTR has already been redeemed
    cursor.execute("SELECT utr_ref, username FROM utr_transactions WHERE utr_ref = ?", (clean_utr,))
    existing_utr = cursor.fetchone()
    if existing_utr:
        conn.close()
        raise HTTPException(
            status_code=400, 
            detail=f"Security Violation: UTR {clean_utr} has already been redeemed and processed by @{existing_utr[1]}."
        )

    # Fetch current user wallet balance
    cursor.execute("SELECT cult_balance FROM users WHERE username = ?", (req.username,))
    row = cursor.fetchone()
    current_bal = row[0] if row and row[0] is not None else 0.0
    
    new_balance = current_bal + req.amount
    inr_amount = req.amount * 100.0
    timestamp_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    # Record UTR payment transaction
    cursor.execute(
        "INSERT INTO utr_transactions (utr_ref, username, cult_amount, inr_amount, timestamp, status) VALUES (?, ?, ?, ?, ?, ?)",
        (clean_utr, req.username, req.amount, inr_amount, timestamp_str, "VERIFIED_AND_CREDITED")
    )

    # Credit wallet
    cursor.execute("UPDATE users SET cult_balance = ? WHERE username = ?", (new_balance, req.username))
    conn.commit()
    conn.close()
    
    topup_receipt = {
        "receiptId": f"TOP-{int(time.time())}",
        "utrRef": clean_utr,
        "username": req.username,
        "cultCredited": req.amount,
        "inrPaid": inr_amount,
        "date": timestamp_str,
        "recipientUPI": "prajjwal5655@okicici",
        "recipientName": "Prajjwal Maurya",
        "status": "Verified & Credited"
    }

    return {
        "status": "success", 
        "username": req.username, 
        "cultBalance": new_balance, 
        "credited": req.amount,
        "receipt": topup_receipt
    }

@app.get("/api/orders/{username}")
async def get_orders(username: str, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    if user_payload["username"] != username:
        raise HTTPException(status_code=403, detail="Access denied: Cannot fetch order history for another user.")
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT id, username, items_json, total, shipping_json, payment_method, timestamp, status, receipt_json FROM orders WHERE username = ? ORDER BY rowid DESC", (username,))
    rows = cursor.fetchall()
    conn.close()
    
    orders = []
    for r in rows:
        orders.append({
            "id": r[0],
            "username": r[1],
            "items": json.loads(r[2]),
            "total": r[3],
            "shipping": json.loads(r[4]),
            "paymentMethod": r[5],
            "timestamp": r[6],
            "status": r[7],
            "receipt": json.loads(r[8]) if r[8] else None
        })
    return orders

@app.post("/api/orders")
async def create_order(order: OrderModel, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    
    if order.paymentMethod == 'cult_wallet':
        cursor.execute("SELECT cult_balance FROM users WHERE username = ?", (user_payload["username"],))
        row = cursor.fetchone()
        current_bal = row[0] if row and row[0] is not None else 0.0
        order_total = float(order.total)
        
        if current_bal < order_total:
            conn.close()
            raise HTTPException(status_code=400, detail=f"Insufficient CULT Balance. You have {current_bal} CULT, but order total is {order_total} CULT.")
            
        new_balance = current_bal - order_total
        cursor.execute("UPDATE users SET cult_balance = ? WHERE username = ?", (new_balance, user_payload["username"]))

    cursor.execute(
        "INSERT INTO orders (id, username, items_json, total, shipping_json, payment_method, timestamp, status, receipt_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            order.id,
            order.username,
            json.dumps(order.items),
            order.total,
            json.dumps(order.shipping),
            order.paymentMethod,
            order.timestamp,
            order.status,
            json.dumps(order.receipt) if order.receipt else None
        )
    )
    conn.commit()
    conn.close()
    return {"status": "success", "order_id": order.id}

@app.websocket("/ws/chat/global")
async def global_chat_ws(websocket: WebSocket, token: Optional[str] = Query(None)):
    if not token:
        await websocket.close(code=4001)
        return
    
    try:
        user_payload = verify_jwt_token(token)
    except Exception:
        await websocket.close(code=4003)
        return

    await manager.connect(websocket, "global")
    try:
        conn = sqlite3.connect(DB_FILE)
        cursor = conn.cursor()
        cursor.execute("SELECT id, sender, text, timestamp FROM messages WHERE room_id = 'global' ORDER BY id ASC LIMIT 50")
        history = cursor.fetchall()
        conn.close()
        
        for msg in history:
            msg_obj = {"id": msg[0], "sender": msg[1], "text": msg[2], "timestamp": msg[3]}
            await websocket.send_text(json.dumps(msg_obj))
            
        while True:
            raw_data = await websocket.receive_text()
            if len(raw_data) > 4096:
                continue
            try:
                msg_data = json.loads(raw_data)
                msg_data["sender"] = user_payload["username"]
                await manager.broadcast(msg_data, "global")
            except json.JSONDecodeError:
                pass
    except WebSocketDisconnect:
        manager.disconnect(websocket, "global")

@app.websocket("/ws/chat/private/{room_id}")
async def private_chat_ws(websocket: WebSocket, room_id: str, token: Optional[str] = Query(None)):
    if not token:
        await websocket.close(code=4001)
        return
    
    try:
        user_payload = verify_jwt_token(token)
    except Exception:
        await websocket.close(code=4003)
        return

    if user_payload["username"] not in room_id.split("_"):
        await websocket.close(code=4003)
        return

    await manager.connect(websocket, room_id)
    try:
        conn = sqlite3.connect(DB_FILE)
        cursor = conn.cursor()
        cursor.execute("SELECT id, sender, text, timestamp FROM messages WHERE room_id = ? ORDER BY id ASC LIMIT 50", (room_id,))
        history = cursor.fetchall()
        conn.close()
        
        for msg in history:
            msg_obj = {"id": msg[0], "sender": msg[1], "text": msg[2], "timestamp": msg[3]}
            await websocket.send_text(json.dumps(msg_obj))
            
        while True:
            raw_data = await websocket.receive_text()
            if len(raw_data) > 4096:
                continue
            try:
                msg_data = json.loads(raw_data)
                msg_data["sender"] = user_payload["username"]
                await manager.broadcast(msg_data, room_id)
            except json.JSONDecodeError:
                pass
    except WebSocketDisconnect:
        manager.disconnect(websocket, room_id)

# ============ GROUP CHAT ENDPOINTS ============

@app.post("/api/groups")
async def create_group(req: GroupCreateRequest, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    group_id = f"grp_{uuid.uuid4().hex[:12]}"
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    
    cursor.execute(
        "INSERT INTO groups (id, name, creator, description, created_at) VALUES (?, ?, ?, ?, ?)",
        (group_id, req.name, user_payload["username"], req.description, timestamp)
    )
    
    # Add creator as admin
    cursor.execute(
        "INSERT INTO group_members (group_id, username, role, joined_at) VALUES (?, ?, ?, ?)",
        (group_id, user_payload["username"], "admin", timestamp)
    )
    
    # Add other members
    for member in req.members:
        if member != user_payload["username"]:
            cursor.execute(
                "INSERT OR IGNORE INTO group_members (group_id, username, role, joined_at) VALUES (?, ?, ?, ?)",
                (group_id, member, "member", timestamp)
            )
    
    conn.commit()
    conn.close()
    
    return {"status": "success", "group_id": group_id, "name": req.name}

@app.get("/api/groups")
async def get_user_groups(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT g.id, g.name, g.creator, g.description, g.created_at, gm.role
        FROM groups g
        JOIN group_members gm ON g.id = gm.group_id
        WHERE gm.username = ?
        ORDER BY g.created_at DESC
    """, (user_payload["username"],))
    rows = cursor.fetchall()
    conn.close()
    
    groups = []
    for r in rows:
        groups.append({
            "id": r[0],
            "name": r[1],
            "creator": r[2],
            "description": r[3],
            "created_at": r[4],
            "role": r[5]
        })
    return groups

@app.get("/api/groups/{group_id}/members")
async def get_group_members(group_id: str, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    # Verify user is member of group
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT 1 FROM group_members WHERE group_id = ? AND username = ?", (group_id, user_payload["username"]))
    if not cursor.fetchone():
        conn.close()
        raise HTTPException(status_code=403, detail="Not a member of this group")
    
    cursor.execute("SELECT username, role, joined_at FROM group_members WHERE group_id = ?", (group_id,))
    rows = cursor.fetchall()
    conn.close()
    
    members = []
    for r in rows:
        members.append({"username": r[0], "role": r[1], "joined_at": r[2]})
    return members

@app.post("/api/groups/{group_id}/members")
async def add_group_member(group_id: str, member_data: dict, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    # Verify user is admin
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT role FROM group_members WHERE group_id = ? AND username = ?", (group_id, user_payload["username"]))
    row = cursor.fetchone()
    if not row or row[0] != "admin":
        conn.close()
        raise HTTPException(status_code=403, detail="Only admins can add members")
    
    username = member_data.get("username")
    if not username:
        conn.close()
        raise HTTPException(status_code=400, detail="Username required")
    
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    cursor.execute(
        "INSERT OR IGNORE INTO group_members (group_id, username, role, joined_at) VALUES (?, ?, ?, ?)",
        (group_id, username, "member", timestamp)
    )
    conn.commit()
    conn.close()
    
    return {"status": "success"}

@app.websocket("/ws/chat/group/{group_id}")
async def group_chat_ws(websocket: WebSocket, group_id: str, token: Optional[str] = Query(None)):
    if not token:
        await websocket.close(code=4001)
        return
    
    try:
        user_payload = verify_jwt_token(token)
    except Exception:
        await websocket.close(code=4003)
        return
    
    # Verify user is member of group
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT 1 FROM group_members WHERE group_id = ? AND username = ?", (group_id, user_payload["username"]))
    if not cursor.fetchone():
        conn.close()
        await websocket.close(code=4003)
        return
    conn.close()
    
    await manager.connect_group(websocket, group_id)
    try:
        conn = sqlite3.connect(DB_FILE)
        cursor = conn.cursor()
        cursor.execute("SELECT id, sender, text, timestamp FROM group_messages WHERE group_id = ? ORDER BY id ASC LIMIT 50", (group_id,))
        history = cursor.fetchall()
        conn.close()
        
        for msg in history:
            msg_obj = {"id": msg[0], "sender": msg[1], "text": msg[2], "timestamp": msg[3]}
            await websocket.send_text(json.dumps(msg_obj))
            
        while True:
            raw_data = await websocket.receive_text()
            if len(raw_data) > 4096:
                continue
            try:
                msg_data = json.loads(raw_data)
                msg_data["sender"] = user_payload["username"]
                await manager.broadcast_group(msg_data, group_id)
            except json.JSONDecodeError:
                pass
    except WebSocketDisconnect:
        manager.disconnect_group(websocket, group_id)

# ============ NOTIFICATION ENDPOINTS ============

@app.get("/api/notifications")
async def get_notifications(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, username, type, title, message, data_json, is_read, timestamp
        FROM notifications WHERE username = ? ORDER BY timestamp DESC LIMIT 50
    """, (user_payload["username"],))
    rows = cursor.fetchall()
    conn.close()
    
    notifications = []
    for r in rows:
        notifications.append({
            "id": r[0],
            "username": r[1],
            "type": r[2],
            "title": r[3],
            "message": r[4],
            "data": json.loads(r[5]) if r[5] else None,
            "is_read": bool(r[6]),
            "timestamp": r[7]
        })
    return notifications

@app.post("/api/notifications/{notification_id}/read")
async def mark_notification_read(notification_id: int, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("UPDATE notifications SET is_read = 1 WHERE id = ? AND username = ?", (notification_id, user_payload["username"]))
    conn.commit()
    conn.close()
    return {"status": "success"}

@app.post("/api/notifications/read-all")
async def mark_all_notifications_read(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("UPDATE notifications SET is_read = 1 WHERE username = ?", (user_payload["username"],))
    conn.commit()
    conn.close()
    return {"status": "success"}

# ============ NOTIFICATION PREFERENCES ============

class NotificationPreferencesModel(BaseModel):
    email_enabled: bool = False
    push_enabled: bool = True
    order_updates: bool = True
    delivery_updates: bool = True
    payment_updates: bool = True
    chat_messages: bool = True
    marketing: bool = False

@app.get("/api/notifications/preferences")
async def get_notification_preferences(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM notification_preferences WHERE username = ?", (user_payload["username"],))
    row = cursor.fetchone()
    conn.close()
    
    if row:
        return {
            "username": row[0],
            "email_enabled": bool(row[1]),
            "push_enabled": bool(row[2]),
            "order_updates": bool(row[3]),
            "delivery_updates": bool(row[4]),
            "payment_updates": bool(row[5]),
            "chat_messages": bool(row[6]),
            "marketing": bool(row[7]),
            "updated_at": row[8]
        }
    else:
        # Return defaults
        return {
            "username": user_payload["username"],
            "email_enabled": False,
            "push_enabled": True,
            "order_updates": True,
            "delivery_updates": True,
            "payment_updates": True,
            "chat_messages": True,
            "marketing": False,
            "updated_at": datetime.utcnow().isoformat()
        }

@app.post("/api/notifications/preferences")
async def update_notification_preferences(prefs: NotificationPreferencesModel, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        INSERT OR REPLACE INTO notification_preferences 
        (username, email_enabled, push_enabled, order_updates, delivery_updates, payment_updates, chat_messages, marketing, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        user_payload["username"],
        int(prefs.email_enabled),
        int(prefs.push_enabled),
        int(prefs.order_updates),
        int(prefs.delivery_updates),
        int(prefs.payment_updates),
        int(prefs.chat_messages),
        int(prefs.marketing),
        datetime.utcnow().isoformat()
    ))
    conn.commit()
    conn.close()
    
    return {"status": "success", "message": "Notification preferences updated"}

# ============ DELIVERY TRACKING ENDPOINTS ============

@app.get("/api/deliveries/{username}")
async def get_deliveries(username: str, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    if user_payload["username"] != username:
        raise HTTPException(status_code=403, detail="Access denied")
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, order_id, seller, buyer, status, tracking_number, carrier, 
               shipped_at, estimated_delivery, delivered_at, created_at, updated_at
        FROM deliveries WHERE buyer = ? OR seller = ? ORDER BY created_at DESC
    """, (username, username))
    rows = cursor.fetchall()
    conn.close()
    
    deliveries = []
    for r in rows:
        deliveries.append({
            "id": r[0],
            "order_id": r[1],
            "seller": r[2],
            "buyer": r[3],
            "status": r[4],
            "tracking_number": r[5],
            "carrier": r[6],
            "shipped_at": r[7],
            "estimated_delivery": r[8],
            "delivered_at": r[9],
            "created_at": r[10],
            "updated_at": r[11]
        })
    return deliveries

@app.post("/api/deliveries")
async def create_delivery(delivery_data: dict, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    delivery_id = f"DEL-{uuid.uuid4().hex[:10].upper()}"
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO deliveries (id, order_id, seller, buyer, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (delivery_id, delivery_data["order_id"], delivery_data["seller"], delivery_data["buyer"], "ready_for_shipment", timestamp, timestamp))
    conn.commit()
    conn.close()
    
    # Notify buyer
    await manager.send_notification(delivery_data["buyer"], {
        "type": "delivery_created",
        "title": "Order Ready for Shipment",
        "message": f"Your order {delivery_data['order_id']} is ready for shipment!",
        "data": {"delivery_id": delivery_id, "order_id": delivery_data["order_id"]}
    })
    
    return {"status": "success", "delivery_id": delivery_id}

@app.post("/api/deliveries/{delivery_id}/update")
async def update_delivery(delivery_id: str, req: DeliveryUpdateModel, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT seller, buyer, order_id FROM deliveries WHERE id = ?", (delivery_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Delivery not found")
    
    seller, buyer, order_id = row
    if user_payload["username"] != seller and user_payload["role"] != "admin":
        conn.close()
        raise HTTPException(status_code=403, detail="Only seller can update delivery")
    
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    updates = ["status = ?", "updated_at = ?"]
    params = [req.status, timestamp]
    
    if req.tracking_number:
        updates.append("tracking_number = ?")
        params.append(req.tracking_number)
    if req.carrier:
        updates.append("carrier = ?")
        params.append(req.carrier)
    if req.estimated_delivery:
        updates.append("estimated_delivery = ?")
        params.append(req.estimated_delivery)
    if req.status == "delivered":
        updates.append("delivered_at = ?")
        params.append(timestamp)
    elif req.status == "shipped":
        updates.append("shipped_at = ?")
        params.append(timestamp)
    
    params.append(delivery_id)
    cursor.execute(f"UPDATE deliveries SET {', '.join(updates)} WHERE id = ?", params)
    conn.commit()
    conn.close()
    
    # Notify buyer
    status_messages = {
        "shipped": f"Your order {order_id} has been shipped!",
        "out_for_delivery": f"Your order {order_id} is out for delivery!",
        "delivered": f"Your order {order_id} has been delivered!"
    }
    
    if req.status in status_messages:
        await manager.send_notification(buyer, {
            "type": "delivery_update",
            "title": "Delivery Update",
            "message": status_messages[req.status],
            "data": {"delivery_id": delivery_id, "order_id": order_id, "status": req.status}
        })
    
    return {"status": "success"}

@app.post("/api/orders/{order_id}/confirm-delivery")
async def confirm_delivery(order_id: str, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT username, status, receipt_json FROM orders WHERE id = ?", (order_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Order not found")
    
    buyer, status, receipt_json = row
    if user_payload["username"] != buyer:
        conn.close()
        raise HTTPException(status_code=403, detail="Only buyer can confirm delivery")
    
    if status not in ["delivered", "shipped", "out_for_delivery"]:
        conn.close()
        raise HTTPException(status_code=400, detail="Order not yet delivered")
    
    cursor.execute("UPDATE orders SET status = ? WHERE id = ?", ("completed", order_id))
    conn.commit()
    conn.close()
    
    # Update delivery status
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("UPDATE deliveries SET status = ?, delivered_at = ?, updated_at = ? WHERE order_id = ?",
                   ("confirmed", datetime.now().strftime("%Y-%m-%d %H:%M:%S"), datetime.now().strftime("%Y-%m-%d %H:%M:%S"), order_id))
    conn.commit()
    conn.close()
    
    # Notify seller
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT seller FROM orders WHERE id = ?", (order_id,))
    row = cursor.fetchone()
    conn.close()
    
    if row:
        await manager.send_notification(row[0], {
            "type": "delivery_confirmed",
            "title": "Delivery Confirmed",
            "message": f"Buyer confirmed delivery for order {order_id}",
            "data": {"order_id": order_id}
        })
    
    return {"status": "success"}

# ============ SELLER ORDER MANAGEMENT ============

@app.get("/api/seller/orders")
async def get_seller_orders(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    if user_payload["role"] != "seller":
        raise HTTPException(status_code=403, detail="Only sellers can access this endpoint")
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT o.id, o.username, o.items_json, o.total, o.shipping_json, o.payment_method, 
               o.timestamp, o.status, o.receipt_json
        FROM orders o
        JOIN items i ON JSON_EXTRACT(o.items_json, '$[0].seller') = i.seller
        WHERE i.seller = ?
        ORDER BY o.timestamp DESC
    """, (user_payload["username"],))
    rows = cursor.fetchall()
    conn.close()
    
    orders = []
    for r in rows:
        orders.append({
            "id": r[0],
            "username": r[1],
            "items": json.loads(r[2]),
            "total": r[3],
            "shipping": json.loads(r[4]),
            "paymentMethod": r[5],
            "timestamp": r[6],
            "status": r[7],
            "receipt": json.loads(r[8]) if r[8] else None
        })
    return orders

@app.post("/api/seller/orders/{order_id}/ship")
async def seller_ship_order(order_id: str, ship_data: dict, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    if user_payload["role"] != "seller":
        raise HTTPException(status_code=403, detail="Only sellers can ship orders")
    
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT username, items_json FROM orders WHERE id = ?", (order_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Order not found")
    
    buyer, items_json = row
    items = json.loads(items_json)
    seller_items = [item for item in items if item.get("seller") == user_payload["username"]]
    if not seller_items:
        conn.close()
        raise HTTPException(status_code=403, detail="No items from this seller in order")
    
    # Update order status
    cursor.execute("UPDATE orders SET status = ? WHERE id = ?", ("shipped", order_id))
    
    # Create delivery record
    delivery_id = f"DEL-{uuid.uuid4().hex[:10].upper()}"
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    cursor.execute("""
        INSERT INTO deliveries (id, order_id, seller, buyer, status, tracking_number, carrier, shipped_at, estimated_delivery, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        delivery_id, order_id, user_payload["username"], buyer, "shipped",
        ship_data.get("tracking_number"), ship_data.get("carrier"),
        timestamp, ship_data.get("estimated_delivery"), timestamp, timestamp
    ))
    conn.commit()
    conn.close()
    
    # Notify buyer
    await manager.send_notification(buyer, {
        "type": "order_shipped",
        "title": "Order Shipped",
        "message": f"Your order {order_id} has been shipped!",
        "data": {
            "delivery_id": delivery_id,
            "order_id": order_id,
            "tracking_number": ship_data.get("tracking_number"),
            "carrier": ship_data.get("carrier")
        }
    })
    
    return {"status": "success", "delivery_id": delivery_id}

# ============ WEB3/BLOCKCHAIN INTEGRATION ============

class Web3PaymentVerify(BaseModel):
    tx_hash: str
    amount: float
    order_id: Optional[str] = None

class Web3OrderCreate(BaseModel):
    item_ids: List[int]
    titles: List[str]
    prices: List[str]
    sellers: List[str]
    total_price: str

@app.get("/api/web3/contract")
async def get_contract_info():
    return {
        "contract_address": "0x71C7656EC7ab88b098defB751B7401B5f6d8976F",
        "network": "Ethereum Sepolia Testnet",
        "chain_id": 11155111,
        "rpc_url": "https://sepolia.infura.io/v3/YOUR_KEY",
        "cult_token": "0x0000000000000000000000000000000000000000",
        "abi": [
            "function createOrder(uint256[] _itemIds, string[] _titles, uint256[] _prices, address[] _sellers) external payable",
            "function shipOrder(uint256 _orderId, string _trackingNumber, string _carrier, uint256 _estimatedDelivery) external",
            "function markDelivered(uint256 _orderId) external",
            "function confirmReceipt(uint256 _orderId) external",
            "function autoConfirmAfterTimeout(uint256 _orderId) external",
            "function raiseDispute(uint256 _orderId, string _reason) external",
            "function getOrder(uint256 _orderId) external view returns (tuple)",
            "function getOrdersByBuyer(address _buyer) external view returns (uint256[])",
            "function getOrdersBySeller(address _seller) external view returns (uint256[])",
            "event OrderCreated(uint256 indexed id, address indexed buyer, uint256 totalPrice, uint256 itemCount)",
            "event OrderShipped(uint256 indexed id, string trackingNumber, string carrier, uint256 estimatedDelivery)",
            "event OrderDelivered(uint256 indexed id)",
            "event OrderConfirmed(uint256 indexed id, address indexed buyer)",
            "event PaymentReleased(uint256 indexed id, address indexed seller, uint256 amount)"
        ]
    }

@app.post("/api/web3/verify-payment")
async def verify_web3_payment(payment_data: Web3PaymentVerify, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    # In production, verify transaction on blockchain using ethers.js/web3.py
    # For now, simulate verification with basic validation
    tx_hash = payment_data.tx_hash
    amount = payment_data.amount
    
    if not tx_hash or not amount:
        raise HTTPException(status_code=400, detail="Transaction hash and amount required")
    
    if not tx_hash.startswith("0x") or len(tx_hash) != 66:
        raise HTTPException(status_code=400, detail="Invalid transaction hash format")
    
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Amount must be positive")
    
    # Simulate successful verification
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT cult_balance FROM users WHERE username = ?", (user_payload["username"],))
    row = cursor.fetchone()
    current_bal = row[0] if row and row[0] is not None else 0.0
    new_balance = current_bal + float(amount)
    cursor.execute("UPDATE users SET cult_balance = ? WHERE username = ?", (new_balance, user_payload["username"]))
    conn.commit()
    conn.close()
    
    # Create notification for web3 payment
    await manager.send_notification(user_payload["username"], {
        "type": "web3_payment_verified",
        "title": "Web3 Payment Verified",
        "message": f"Blockchain payment of {amount} CULT confirmed on-chain",
        "data": {"tx_hash": tx_hash, "amount": amount}
    })
    
    return {
        "status": "verified",
        "tx_hash": tx_hash,
        "amount": amount,
        "new_balance": new_balance,
        "explorer_url": f"https://sepolia.etherscan.io/tx/{tx_hash}"
    }

@app.post("/api/web3/create-order")
async def create_web3_order(order_data: Web3OrderCreate, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    user_payload = verify_jwt_token(token)
    
    # Validate order data
    if not order_data.item_ids or len(order_data.item_ids) != len(order_data.titles):
        raise HTTPException(status_code=400, detail="Invalid order data")
    
    total_price = sum(float(p) for p in order_data.prices)
    
    return {
        "status": "ready_for_blockchain",
        "contract_address": "0x71C7656EC7ab88b098defB751B7401B5f6d8976F",
        "function": "createOrder",
        "params": {
            "itemIds": order_data.item_ids,
            "titles": order_data.titles,
            "prices": [int(float(p) * 1e18) for p in order_data.prices],  # Convert to wei
            "sellers": order_data.sellers
        },
        "value_wei": int(total_price * 1e18),
        "value_eth": total_price,
        "message": "Use MetaMask to call createOrder with these parameters"
    }

@app.get("/api/web3/order/{order_id}")
async def get_web3_order(order_id: int, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    verify_jwt_token(token)
    
    # In production, call contract.getOrder(order_id)
    # For now, return mock structure
    return {
        "order_id": order_id,
        "message": "Call contract.getOrder(orderId) on-chain to get real data",
        "contract_call": {
            "function": "getOrder",
            "params": [order_id]
        }
    }

@app.get("/api/web3/orders/buyer/{address}")
async def get_web3_buyer_orders(address: str, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    verify_jwt_token(token)
    
    return {
        "address": address,
        "message": "Call contract.getOrdersByBuyer(address) on-chain",
        "contract_call": {
            "function": "getOrdersByBuyer",
            "params": [address]
        }
    }

@app.get("/api/web3/orders/seller/{address}")
async def get_web3_seller_orders(address: str, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization token required.")
    
    token = authorization.split(" ")[1]
    verify_jwt_token(token)
    
    return {
        "address": address,
        "message": "Call contract.getOrdersBySeller(address) on-chain",
        "contract_call": {
            "function": "getOrdersBySeller",
            "params": [address]
        }
    }

# ============ USER NOTIFICATION WEBSOCKET ============

@app.websocket("/ws/notifications")
async def notifications_ws(websocket: WebSocket, token: Optional[str] = Query(None)):
    if not token:
        await websocket.close(code=4001)
        return
    
    try:
        user_payload = verify_jwt_token(token)
    except Exception:
        await websocket.close(code=4003)
        return
    
    await manager.connect_user(websocket, user_payload["username"])
    try:
        # Send unread count on connect
        conn = sqlite3.connect(DB_FILE)
        cursor = conn.cursor()
        cursor.execute("SELECT COUNT(*) FROM notifications WHERE username = ? AND is_read = 0", (user_payload["username"],))
        unread_count = cursor.fetchone()[0]
        conn.close()
        
        await websocket.send_text(json.dumps({
            "type": "unread_count",
            "count": unread_count
        }))
        
        while True:
            raw_data = await websocket.receive_text()
            # Keep connection alive
    except WebSocketDisconnect:
        manager.disconnect_user(websocket, user_payload["username"])

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)