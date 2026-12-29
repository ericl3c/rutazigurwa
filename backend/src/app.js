
require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const cors = require("cors");

const { requireCustomHeader } = require("./middleware/auth");
const pool = require('./db');
const { verifyToken } = require('./services/authToken');

const app = express();
const prod = process.env.NODE_ENV === "production";

// Configure Render's reverse proxy.
if (prod) {
  app.set("trust proxy", 1);
}

console.log("Express trust proxy:", app.get("trust proxy"));
console.log("NODE_ENV:", process.env.NODE_ENV);

// Validate production authentication configuration.
if (
  prod &&
  !process.env.JWT_SECRET &&
  !process.env.AUTH_TOKEN_SECRET &&
  !process.env.SESSION_SECRET
) {
  throw new Error(
    "JWT_SECRET, AUTH_TOKEN_SECRET, or SESSION_SECRET is required in production."
  );
}

// Allowed frontend origins.
const allowedOrigins = [
  process.env.FRONTEND_URL,

  // Local development.
  "http://localhost:3000",
  "http://127.0.0.1:3000",

  // Production frontends.
  "https://rutazigurwa-jyry.vercel.app",
  "https://ericl3c-rutazigurwa.vercel.app",
  "https://rutazigurwa-5cpx.vercel.app",
]
  .filter(Boolean)
  .map((url) => url.replace(/\/+$/, ""));

app.use(helmet());

// CORS configuration.
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      console.warn("Blocked CORS origin:", origin);
      return callback(new Error("Origin not allowed by CORS"));
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "X-Requested-With",
      "Authorization",
    ],
  })
);

app.use(express.json({ limit: "10kb" }));

// Record every authenticated Developer API request, including rejected requests.
async function auditDeveloperRequest(req, res, next) {
  const header = String(req.get('Authorization') || '').trim().split(/\s+/);
  if (header.length !== 2 || header[0].toLowerCase() !== 'bearer') return next();
  const developer = verifyToken(header[1], 'developer');
  if (!developer) return next();
  try {
    const active = await pool.query(
      'SELECT is_active,email FROM developers WHERE id=$1', [developer.id]
    );
    await pool.query(
      `INSERT INTO developer_audit_logs(developer_id,developer_email,effective_role,action,request_method,request_path)
       VALUES($1,$2,$3,'api_request',$4,$5)`,
      [developer.id, developer.email, developer.selectedRole, req.method, req.path]
    );
    if (!active.rows[0] || !active.rows[0].is_active || active.rows[0].email !== developer.email) {
      return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Developer account is inactive.' } });
    }
    next();
  } catch (error) { next(error); }
}

// Health check.
app.get("/health", (req, res) => {
  res.status(200).json({
    ok: true,
    message: "Family Lottery API is running.",
  });
});

// API routes.
app.use(
  "/api",
  requireCustomHeader,
  auditDeveloperRequest,
  require("./routes/developer"),
  require("./routes/member"),
  require("./routes/admin"),
  require("./routes/finance")
);

// Handle unknown routes.
app.use((req, res) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "Route not found.",
    },
  });
});

// Centralized error handler.
app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  if (err.type === "entity.parse.failed") {
    return res.status(400).json({
      error: {
        code: "BAD_JSON",
        message: "Invalid JSON request body.",
      },
    });
  }

  if (err.message === "Origin not allowed by CORS") {
    return res.status(403).json({
      error: {
        code: "CORS_BLOCKED",
        message: "This frontend origin is not allowed.",
      },
    });
  }

  if (err.status && err.code) {
    return res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
  }

  console.error("API error:", err);

  return res.status(500).json({
    error: {
      code: "SERVER_ERROR",
      message: "Something went wrong. Please try again.",
    },
  });
});

module.exports = app;
