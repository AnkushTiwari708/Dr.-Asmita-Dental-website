const { createServer } = require("node:http");
const { createHash, randomBytes, scryptSync, timingSafeEqual } = require("node:crypto");
const mysql = require("mysql2/promise");
const { readFileSync } = require("node:fs");
const { basename, extname, resolve, sep } = require("node:path");
const readline = require("node:readline/promises");
const { stdin, stdout } = require("node:process");

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 8767);
const MYSQL_CONFIG = {
  host: process.env.MYSQL_HOST || "127.0.0.1",
  port: Number(process.env.MYSQL_PORT || 3307),
  user: process.env.MYSQL_USER || "",
  password: process.env.MYSQL_PASSWORD || "",
  database: process.env.MYSQL_DATABASE || "dr_asmita_clinic",
  waitForConnections: true,
  connectionLimit: 10,
  charset: "utf8mb4",
  timezone: "Z",
  dateStrings: true
};
const db = mysql.createPool(MYSQL_CONFIG);
const SESSION_DAYS = 7;
const MAX_BODY_BYTES = 16 * 1024;
const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};
const SERVICES = new Set([
  "Root canal treatment",
  "Dental implants",
  "Tooth extraction",
  "Kids dentistry",
  "Cleaning & check-ups",
  "Fillings & cavity care",
  "General consultation"
]);
const STATUSES = new Set(["pending", "confirmed", "completed", "cancelled"]);
const loginAttempts = new Map();
let databaseReady = false;

async function initializeDatabase() {
  if (!MYSQL_CONFIG.user) {
    throw new Error("MYSQL_USER is required. Set the MySQL connection values in the .env file.");
  }
  if (!Number.isInteger(MYSQL_CONFIG.port) || MYSQL_CONFIG.port < 1 || MYSQL_CONFIG.port > 65535) {
    throw new Error("MYSQL_PORT must be a valid TCP port.");
  }

  await db.query("SELECT 1");
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(254) NOT NULL,
      phone VARCHAR(32) NOT NULL,
      password_hash CHAR(128) NOT NULL,
      password_salt CHAR(32) NOT NULL,
      role ENUM('patient', 'admin') NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY users_email_unique (email)
    ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash CHAR(64) NOT NULL,
      user_id BIGINT UNSIGNED NOT NULL,
      expires_at BIGINT UNSIGNED NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (token_hash),
      KEY sessions_expiry (expires_at),
      CONSTRAINT sessions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS appointments (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      patient_id BIGINT UNSIGNED NOT NULL,
      service VARCHAR(100) NOT NULL,
      appointment_date DATE NOT NULL,
      appointment_time TIME NOT NULL,
      note VARCHAR(500) NOT NULL DEFAULT '',
      status ENUM('pending', 'confirmed', 'completed', 'cancelled') NOT NULL DEFAULT 'pending',
      active_slot TINYINT GENERATED ALWAYS AS (
        CASE WHEN status IN ('pending', 'confirmed') THEN 1 ELSE NULL END
      ) STORED,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY appointments_reserved_slot (appointment_date, appointment_time, active_slot),
      KEY appointments_patient (patient_id, appointment_date),
      CONSTRAINT appointments_patient_fk FOREIGN KEY (patient_id) REFERENCES users(id)
    ) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
  `);
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function secureStringEqual(actual, expected) {
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

function serializeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role
  };
}

function sendJson(response, status, value, extraHeaders = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    ...extraHeaders
  });
  response.end(JSON.stringify(value));
}

function sendError(response, status, message) {
  sendJson(response, status, { error: message });
}

function getCookies(request) {
  const cookies = new Map();
  for (const pair of (request.headers.cookie || "").split(";")) {
    const separator = pair.indexOf("=");
    if (separator > 0) {
      cookies.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
    }
  }
  return cookies;
}

async function getSession(request) {
  const token = getCookies(request).get("clinic_session");
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const [users] = await db.execute(`
    SELECT users.id, users.name, users.email, users.phone, users.role
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `, [hashToken(token), Date.now()]);
  return users[0] || null;
}

async function readJson(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const error = new Error("Request is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (total === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.status = 400;
    throw error;
  }
}

function normalizeText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function validateCredentials(data, includeName = false) {
  const name = normalizeText(data.name, 100);
  const email = normalizeText(data.email, 254).toLowerCase();
  const phone = normalizeText(data.phone, 32);
  const password = typeof data.password === "string" ? data.password : "";
  if (includeName && (name.length < 2 || /[<>]/.test(name))) {
    return { error: "Enter your name (at least 2 characters)." };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Enter a valid email address." };
  }
  if (includeName && !/^[+()\d\s-]{7,32}$/.test(phone)) {
    return { error: "Enter a valid phone number." };
  }
  if (password.length < 10 || password.length > 200) {
    return { error: "Password must be between 10 and 200 characters." };
  }
  return { name, email, phone, password };
}

function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(password, salt, 64).toString("hex");
  return { hash, salt };
}

function passwordMatches(password, salt, expectedHash) {
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function setSessionCookie(response, token) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `clinic_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`
  );
}

function clearSessionCookie(response) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader("Set-Cookie", `clinic_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
}

async function createSession(response, userId) {
  const token = randomBytes(32).toString("hex");
  const expiresAt = Date.now() + SESSION_DAYS * 86400 * 1000;
  await db.execute("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)", [
    hashToken(token),
    userId,
    expiresAt
  ]);
  setSessionCookie(response, token);
}

function enforceSameOrigin(request, response) {
  const origin = request.headers.origin;
  if (!origin) return true;
  const host = request.headers.host;
  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    sendError(response, 403, "Request origin is not allowed.");
    return false;
  }
  if (!host || parsedOrigin.host !== host) {
    sendError(response, 403, "Request origin is not allowed.");
    return false;
  }
  return true;
}

async function authenticate(request, response, role) {
  const user = await getSession(request);
  if (!user) {
    sendError(response, 401, "Please log in to continue.");
    return null;
  }
  if (role && user.role !== role) {
    sendError(response, 403, "You do not have permission to access this resource.");
    return null;
  }
  return user;
}

async function countAdmins() {
  const [rows] = await db.execute("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'");
  return Number(rows[0].count);
}

function getSetupSecret() {
  if (process.env.ADMIN_SETUP_KEY) return process.env.ADMIN_SETUP_KEY;
  if (process.env.NODE_ENV === "production") return null;
  if (!globalThis.adminSetupSecret) {
    globalThis.adminSetupSecret = randomBytes(24).toString("base64url");
    console.log(`\nFirst admin setup key (enter this once on /admin): ${globalThis.adminSetupSecret}\n`);
  }
  return globalThis.adminSetupSecret;
}

function todayInIndia() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function validateAppointment(data) {
  const service = normalizeText(data.service, 100);
  const appointmentDate = normalizeText(data.date, 10);
  const appointmentTime = normalizeText(data.time, 5);
  const note = normalizeText(data.note, 500);
  if (!SERVICES.has(service)) return { error: "Choose a listed clinic service." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(appointmentDate)) return { error: "Choose a valid appointment date." };
  const parsedDate = new Date(`${appointmentDate}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== appointmentDate) {
    return { error: "Choose a valid appointment date." };
  }
  if (appointmentDate < todayInIndia()) return { error: "Appointment date cannot be in the past." };
  if (appointmentDate > `${Number(todayInIndia().slice(0, 4)) + 1}${todayInIndia().slice(4)}`) {
    return { error: "Appointments can be booked up to one year in advance." };
  }
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(appointmentTime)) {
    return { error: "Choose a valid appointment time." };
  }
  return { service, appointmentDate, appointmentTime, note };
}

function mapAppointment(row) {
  return {
    id: row.id,
    patientId: row.patient_id,
    patientName: row.patient_name,
    patientEmail: row.patient_email,
    patientPhone: row.patient_phone,
    service: row.service,
    date: row.appointment_date,
    time: row.appointment_time,
    note: row.note,
    status: row.status,
    createdAt: row.created_at
  };
}

function serveStatic(pathname, response) {
  const routes = {
    "/": "index.html",
    "/admin": "admin.html",
    "/admin/": "admin.html"
  };
  const staticFiles = new Set(["index.html", "styles.css", "script.js", "admin.html", "admin.css", "admin.js"]);
  const filename = routes[pathname] || pathname.slice(1);
  if (!staticFiles.has(filename) || filename.includes("\0")) {
    sendError(response, 404, "Page not found.");
    return;
  }
  const filePath = resolve(ROOT, filename);
  if (!filePath.startsWith(`${ROOT}${sep}`) || basename(filePath).startsWith(".")) {
    sendError(response, 404, "Page not found.");
    return;
  }
  let content;
  try {
    content = readFileSync(filePath);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EISDIR") {
      sendError(response, 404, "Page not found.");
      return;
    }
    throw error;
  }
  response.writeHead(200, {
    "Content-Type": MIME_TYPES[extname(filePath)] || "application/octet-stream",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY"
  });
  response.end(content);
}

async function handleApi(request, response, url) {
  const { pathname } = url;
  const method = request.method;

  if (method !== "GET" && !enforceSameOrigin(request, response)) return;

  if (pathname === "/api/setup" && method === "GET") {
    return sendJson(response, 200, { required: await countAdmins() === 0 });
  }

  if (pathname === "/api/setup/admin" && method === "POST") {
    if (await countAdmins() > 0) return sendError(response, 409, "Admin setup is already complete.");
    const data = await readJson(request);
    const setupSecret = getSetupSecret();
    if (!setupSecret || typeof data.setupKey !== "string" ||
        !secureStringEqual(data.setupKey, setupSecret)) {
      return sendError(response, 403, "Invalid admin setup key.");
    }
    const fields = validateCredentials(data, true);
    if (fields.error) return sendError(response, 400, fields.error);
    const { hash, salt } = hashPassword(fields.password);
    let result;
    try {
      [result] = await db.execute(`
        INSERT INTO users (name, email, phone, password_hash, password_salt, role)
        VALUES (?, ?, ?, ?, ?, 'admin')
      `, [fields.name, fields.email, fields.phone, hash, salt]);
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") return sendError(response, 409, "An account with this email already exists.");
      throw error;
    }
    globalThis.adminSetupSecret = null;
    await createSession(response, result.insertId);
    return sendJson(response, 201, {
      user: serializeUser({ id: result.insertId, ...fields, role: "admin" })
    });
  }

  if (pathname === "/api/register" && method === "POST") {
    const data = await readJson(request);
    const fields = validateCredentials(data, true);
    if (fields.error) return sendError(response, 400, fields.error);
    const { hash, salt } = hashPassword(fields.password);
    let result;
    try {
      [result] = await db.execute(`
        INSERT INTO users (name, email, phone, password_hash, password_salt, role)
        VALUES (?, ?, ?, ?, ?, 'patient')
      `, [fields.name, fields.email, fields.phone, hash, salt]);
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        return sendError(response, 409, "An account with this email already exists. Please log in.");
      }
      throw error;
    }
    const user = {
      id: result.insertId,
      name: fields.name,
      email: fields.email,
      phone: fields.phone,
      role: "patient"
    };
    await createSession(response, user.id);
    return sendJson(response, 201, { user: serializeUser(user) });
  }

  if (pathname === "/api/login" && method === "POST") {
    const data = await readJson(request);
    const email = normalizeText(data.email, 254).toLowerCase();
    const password = typeof data.password === "string" ? data.password : "";
    const [users] = await db.execute("SELECT * FROM users WHERE email = ?", [email]);
    const user = users[0];
    const address = request.socket.remoteAddress || "unknown";
    const recentAttempts = (loginAttempts.get(address) || []).filter((time) => time > Date.now() - 15 * 60 * 1000);
    if (recentAttempts.length >= 10) {
      loginAttempts.set(address, recentAttempts);
      return sendError(response, 429, "Too many login attempts. Please wait 15 minutes and try again.");
    }
    const valid = user && password.length >= 10 && password.length <= 200 &&
      passwordMatches(password, user.password_salt, user.password_hash);
    if (!valid) {
      recentAttempts.push(Date.now());
      loginAttempts.set(address, recentAttempts);
      return sendError(response, 401, "Email or password is incorrect.");
    }
    loginAttempts.delete(address);
    await createSession(response, user.id);
    return sendJson(response, 200, { user: serializeUser(user) });
  }

  if (pathname === "/api/logout" && method === "POST") {
    const token = getCookies(request).get("clinic_session");
    if (token && /^[a-f0-9]{64}$/.test(token)) {
      await db.execute("DELETE FROM sessions WHERE token_hash = ?", [hashToken(token)]);
    }
    clearSessionCookie(response);
    return sendJson(response, 200, { ok: true });
  }

  if (pathname === "/api/me" && method === "GET") {
    const user = await getSession(request);
    return sendJson(response, 200, { user: user ? serializeUser(user) : null });
  }

  if (pathname === "/api/appointments" && method === "GET") {
    const user = await authenticate(request, response);
    if (!user) return;
    const [rows] = user.role === "admin"
      ? await db.execute(`
          SELECT appointments.*, users.name AS patient_name,
            users.email AS patient_email, users.phone AS patient_phone
          FROM appointments JOIN users ON users.id = appointments.patient_id
          ORDER BY appointment_date DESC, appointment_time DESC, appointments.id DESC
          LIMIT 500
        `)
      : await db.execute(`
          SELECT appointments.*, users.name AS patient_name,
            users.email AS patient_email, users.phone AS patient_phone
          FROM appointments JOIN users ON users.id = appointments.patient_id
          WHERE patient_id = ?
          ORDER BY appointment_date DESC, appointment_time DESC, appointments.id DESC
        `, [user.id]);
    return sendJson(response, 200, { appointments: rows.map(mapAppointment) });
  }

  if (pathname === "/api/appointments" && method === "POST") {
    const user = await authenticate(request, response, "patient");
    if (!user) return;
    const fields = validateAppointment(await readJson(request));
    if (fields.error) return sendError(response, 400, fields.error);
    let result;
    try {
      [result] = await db.execute(`
        INSERT INTO appointments (patient_id, service, appointment_date, appointment_time, note)
        VALUES (?, ?, ?, ?, ?)
      `, [user.id, fields.service, fields.appointmentDate, fields.appointmentTime, fields.note]);
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        return sendError(response, 409, "That time has already been requested. Please choose another time.");
      }
      throw error;
    }
    const [rows] = await db.execute(`
      SELECT appointments.*, users.name AS patient_name,
        users.email AS patient_email, users.phone AS patient_phone
      FROM appointments JOIN users ON users.id = appointments.patient_id
      WHERE appointments.id = ?
    `, [result.insertId]);
    return sendJson(response, 201, { appointment: mapAppointment(rows[0]) });
  }

  const appointmentRoute = pathname.match(/^\/api\/appointments\/(\d+)(?:\/(status|cancel))?$/);
  if (appointmentRoute && method === "PATCH") {
    const user = await authenticate(request, response);
    if (!user) return;
    const [, id, action] = appointmentRoute;
    const [appointments] = await db.execute("SELECT * FROM appointments WHERE id = ?", [Number(id)]);
    const appointment = appointments[0];
    if (!appointment) return sendError(response, 404, "Appointment not found.");

    if (action === "cancel" && user.role === "patient") {
      if (appointment.patient_id !== user.id) return sendError(response, 404, "Appointment not found.");
      if (appointment.status !== "pending") return sendError(response, 409, "Only pending appointments can be cancelled.");
      await db.execute("UPDATE appointments SET status = 'cancelled' WHERE id = ?", [Number(id)]);
    } else if (action === "status" && user.role === "admin") {
      const data = await readJson(request);
      if (!STATUSES.has(data.status)) return sendError(response, 400, "Choose a valid appointment status.");
      try {
        await db.execute("UPDATE appointments SET status = ? WHERE id = ?", [data.status, Number(id)]);
      } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
          return sendError(response, 409, "Another active appointment already holds this time.");
        }
        throw error;
      }
    } else {
      return sendError(response, 403, "You do not have permission to change this appointment.");
    }
    return sendJson(response, 200, { ok: true });
  }

  return sendError(response, 404, "API route not found.");
}

async function createAdminFromTerminal() {
  await initializeDatabase();
  if (await countAdmins() > 0) {
    console.log("An admin account already exists. Use /admin to log in.");
    await db.end();
    return;
  }
  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    const name = await rl.question("Admin name: ");
    const email = (await rl.question("Admin email: ")).trim().toLowerCase();
    const phone = await rl.question("Admin phone: ");
    const password = await rl.question("Admin password (10+ characters): ");
    const fields = validateCredentials({ name, email, phone, password }, true);
    if (fields.error) throw new Error(fields.error);
    const { hash, salt } = hashPassword(fields.password);
    await db.execute(`
      INSERT INTO users (name, email, phone, password_hash, password_salt, role)
      VALUES (?, ?, ?, ?, ?, 'admin')
    `, [fields.name, fields.email, fields.phone, hash, salt]);
    console.log(`Admin account created for ${fields.email}. Sign in at http://localhost:${PORT}/admin`);
  } finally {
    rl.close();
    await db.end();
  }
}

const server = createServer(async (request, response) => {
  let url;
  try {
    url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      if (!databaseReady) {
        return sendError(response, 503, "Patient accounts and appointments are unavailable until MySQL is configured.");
      }
      await handleApi(request, response, url);
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return sendError(response, 405, "Method not allowed.");
    }
    serveStatic(url.pathname, response);
  } catch (error) {
    console.error("Request failed:", error);
    if (!response.headersSent) sendError(response, error.status || 500, error.status ? error.message : "The request could not be completed.");
    else response.destroy();
  }
});

async function startServer() {
  let adminCount = 0;
  try {
    await initializeDatabase();
    await db.execute("DELETE FROM sessions WHERE expires_at <= ?", [Date.now()]);
    adminCount = await countAdmins();
    databaseReady = true;
  } catch (error) {
    console.error("MySQL is unavailable. The clinic website will still load, but accounts and appointments will not work until MySQL is configured.");
    console.error(error.message);
  }

  server.listen(PORT, () => {
    console.log(`Clinic website: http://localhost:${PORT}`);
    console.log(`Admin dashboard: http://localhost:${PORT}/admin`);
    if (databaseReady) {
      if (adminCount === 0) getSetupSecret();
      if (process.env.NODE_ENV === "production" && adminCount === 0 && !process.env.ADMIN_SETUP_KEY) {
        console.error("Set ADMIN_SETUP_KEY or create the initial admin using `npm run admin` before production use.");
      }
      console.log(`MySQL database: ${MYSQL_CONFIG.database} at ${MYSQL_CONFIG.host}:${MYSQL_CONFIG.port}`);
    } else {
      console.error("Configure MySQL in .env to enable patient and admin accounts and appointment booking.");
    }
  });
}

if (process.argv.includes("--setup-admin")) {
  createAdminFromTerminal().catch((error) => {
    console.error(`Admin setup failed: ${error.message}`);
    db.end().catch((closeError) => console.error("Could not close the MySQL pool:", closeError.message));
    process.exitCode = 1;
  });
} else {
  startServer().catch((error) => {
    console.error("Could not start the clinic web server:", error);
    db.end().catch((closeError) => console.error("Could not close the MySQL pool:", closeError.message));
    process.exitCode = 1;
  });
}
