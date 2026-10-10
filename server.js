require("dotenv").config();

const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");

const app = express();

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET;
const MONGODB_URI = process.env.MONGODB_URI;

// --------------------------------------------------
// 1. CONFIGURATION
// --------------------------------------------------

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error(
    "JWT_SECRET must be set in .env and contain at least 32 characters.",
  );
}

if (!MONGODB_URI) {
  throw new Error("MONGODB_URI is missing from your .env file.");
}

if (
  process.env.NODE_ENV === "production" &&
  JWT_SECRET.toLowerCase().includes("replace_this")
) {
  throw new Error("Replace the example JWT_SECRET before production.");
}

app.disable("x-powered-by");
app.use(cors());
app.use(express.json({ limit: "1mb" }));

// --------------------------------------------------
// 2. MONGODB SCHEMAS
// --------------------------------------------------

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    password_hash: {
      type: String,
      required: true,
    },
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user",
    },
  },
  {
    timestamps: {
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
);

const shelterSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150,
    },
    address: {
      type: String,
      default: "",
      maxlength: 255,
    },
    latitude: {
      type: Number,
      required: true,
      min: -90,
      max: 90,
    },
    longitude: {
      type: Number,
      required: true,
      min: -180,
      max: 180,
    },
    created_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SafeRouteUser",
      default: null,
    },
  },
  {
    timestamps: {
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
);

const emergencySchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150,
    },
    description: {
      type: String,
      default: "",
      maxlength: 2000,
    },
    latitude: {
      type: Number,
      required: true,
      min: -90,
      max: 90,
    },
    longitude: {
      type: Number,
      required: true,
      min: -180,
      max: 180,
    },
    created_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SafeRouteUser",
      default: null,
    },
  },
  {
    timestamps: {
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
);

const routeSchema = new mongoose.Schema(
  {
    user_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SafeRouteUser",
      required: true,
    },
    shelter_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SafeRouteShelter",
      default: null,
    },
    origin_latitude: {
      type: Number,
      required: true,
      min: -90,
      max: 90,
    },
    origin_longitude: {
      type: Number,
      required: true,
      min: -180,
      max: 180,
    },
    destination_latitude: {
      type: Number,
      required: true,
      min: -90,
      max: 90,
    },
    destination_longitude: {
      type: Number,
      required: true,
      min: -180,
      max: 180,
    },
  },
  {
    timestamps: {
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
);

// Explicit collection names keep SafeRoute data organized.
const User = mongoose.model("SafeRouteUser", userSchema, "users");

const Shelter = mongoose.model("SafeRouteShelter", shelterSchema, "shelters");

const Emergency = mongoose.model(
  "SafeRouteEmergency",
  emergencySchema,
  "emergencies",
);

const RouteRequest = mongoose.model("SafeRouteRoute", routeSchema, "routes");

// --------------------------------------------------
// 3. SHARED HELPERS
// --------------------------------------------------

function sendError(res, status, message) {
  return res.status(status).json({ message });
}

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function parseCoordinate(value, min, max) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return null;
  }

  const number = Number(value);

  if (!Number.isFinite(number) || number < min || number > max) {
    return null;
  }

  return number;
}

function publicUser(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

function createToken(user) {
  return jwt.sign(
    {
      id: String(user._id),
      email: user.email,
      role: user.role,
    },
    JWT_SECRET,
    { expiresIn: "8h" },
  );
}

// --------------------------------------------------
// 4. AUTHENTICATION AND ADMIN AUTHORIZATION
// --------------------------------------------------

function authenticate(req, res, next) {
  const authorization = req.headers.authorization || "";

  if (!authorization.startsWith("Bearer ")) {
    return sendError(res, 401, "Please log in first.");
  }

  const token = authorization.slice(7).trim();

  if (!token) {
    return sendError(res, 401, "Please log in first.");
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    return next();
  } catch {
    return sendError(
      res,
      401,
      "Your session is invalid or expired. Please log in again.",
    );
  }
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") {
    return sendError(res, 403, "Administrator access is required.");
  }

  return next();
}

// --------------------------------------------------
// 5. API HEALTH CHECKS
// --------------------------------------------------

app.get("/api", (_req, res) => {
  res.json({
    message: "SafeRoute Emergency Evacuation API is running.",
    status: "ok",
  });
});

app.get(
  "/api/health",
  asyncHandler(async (_req, res) => {
    await mongoose.connection.db.admin().ping();

    res.json({
      status: "ok",
      database: "connected",
    });
  }),
);

// --------------------------------------------------
// 6. USER REGISTRATION
// --------------------------------------------------

app.post(
  "/api/auth/register",
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || "").trim();
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();
    const password = String(req.body?.password || "");

    if (!name || name.length > 100) {
      return sendError(res, 400, "Enter your name (maximum 100 characters).");
    }

    if (!isValidEmail(email) || email.length > 254) {
      return sendError(res, 400, "Enter a valid email address.");
    }

    if (password.length < 8 || password.length > 128) {
      return sendError(res, 400, "Password must contain 8–128 characters.");
    }

    const existingUser = await User.findOne({ email }).lean();

    if (existingUser) {
      return sendError(res, 409, "An account with this email already exists.");
    }

    const password_hash = await bcrypt.hash(password, 12);

    const user = await User.create({
      name,
      email,
      password_hash,
      role: "user",
    });

    return res.status(201).json({
      message: "Registration successful. You can now log in.",
      user: publicUser(user),
    });
  }),
);

// --------------------------------------------------
// 7. USER LOGIN
// --------------------------------------------------

app.post(
  "/api/auth/login",
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();
    const password = String(req.body?.password || "");

    if (!isValidEmail(email) || !password) {
      return sendError(res, 400, "Enter your email and password.");
    }

    const user = await User.findOne({ email });

    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return sendError(res, 401, "Invalid email or password.");
    }

    return res.json({
      token: createToken(user),
      user: publicUser(user),
    });
  }),
);

// --------------------------------------------------
// 8. GET SHELTERS
// Public endpoint.
// --------------------------------------------------

app.get(
  "/api/shelters",
  asyncHandler(async (_req, res) => {
    const rows = await Shelter.find().sort({ name: 1 }).lean();

    return res.json(rows);
  }),
);

// --------------------------------------------------
// 9. ADD SHELTER
// Admin-only endpoint.
// --------------------------------------------------

app.post(
  "/api/shelters",
  authenticate,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || "").trim();
    const address = String(req.body?.address || "").trim();

    const latitude = parseCoordinate(req.body?.latitude, -90, 90);

    const longitude = parseCoordinate(req.body?.longitude, -180, 180);

    if (!name || name.length > 150) {
      return sendError(
        res,
        400,
        "Provide a shelter name of 150 characters or fewer.",
      );
    }

    if (address.length > 255) {
      return sendError(res, 400, "The address is too long.");
    }

    if (latitude === null || longitude === null) {
      return sendError(
        res,
        400,
        "Provide valid latitude and longitude coordinates.",
      );
    }

    const shelter = await Shelter.create({
      name,
      address,
      latitude,
      longitude,
      created_by: req.user.id,
    });

    return res.status(201).json({
      message: "Shelter added.",
      id: String(shelter._id),
    });
  }),
);

// --------------------------------------------------
// 10. GET EMERGENCY POINTS
// Public endpoint.
// --------------------------------------------------

app.get(
  "/api/emergencies",
  asyncHandler(async (_req, res) => {
    const rows = await Emergency.find().sort({ created_at: -1 }).lean();

    return res.json(rows);
  }),
);

// --------------------------------------------------
// 11. ADD EMERGENCY POINT
// Admin-only endpoint.
// --------------------------------------------------

app.post(
  "/api/emergencies",
  authenticate,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const title = String(req.body?.title || "").trim();
    const description = String(req.body?.description || "").trim();

    const latitude = parseCoordinate(req.body?.latitude, -90, 90);

    const longitude = parseCoordinate(req.body?.longitude, -180, 180);

    if (!title || title.length > 150) {
      return sendError(
        res,
        400,
        "Provide an emergency point title of 150 characters or fewer.",
      );
    }

    if (description.length > 2000) {
      return sendError(
        res,
        400,
        "The description must be 2000 characters or fewer.",
      );
    }

    if (latitude === null || longitude === null) {
      return sendError(
        res,
        400,
        "Provide valid latitude and longitude coordinates.",
      );
    }

    const emergency = await Emergency.create({
      title,
      description,
      latitude,
      longitude,
      created_by: req.user.id,
    });

    return res.status(201).json({
      message: "Emergency point added.",
      id: String(emergency._id),
    });
  }),
);

// --------------------------------------------------
// 12. SAVE ROUTE REQUEST
// Requires login.
// Saves coordinates, not a calculated route path.
// --------------------------------------------------

app.post(
  "/api/routes",
  authenticate,
  asyncHandler(async (req, res) => {
    const originLat = parseCoordinate(req.body?.origin_latitude, -90, 90);

    const originLng = parseCoordinate(req.body?.origin_longitude, -180, 180);

    const destinationLat = parseCoordinate(
      req.body?.destination_latitude,
      -90,
      90,
    );

    const destinationLng = parseCoordinate(
      req.body?.destination_longitude,
      -180,
      180,
    );

    if (
      originLat === null ||
      originLng === null ||
      destinationLat === null ||
      destinationLng === null
    ) {
      return sendError(res, 400, "Invalid route coordinates.");
    }

    let shelterId = null;
    const rawShelterId = req.body?.shelter_id;

    if (
      rawShelterId !== undefined &&
      rawShelterId !== null &&
      String(rawShelterId).trim() !== ""
    ) {
      if (!mongoose.isValidObjectId(rawShelterId)) {
        return sendError(res, 400, "Invalid shelter ID.");
      }

      const shelter = await Shelter.findById(rawShelterId).lean();

      if (!shelter) {
        return sendError(res, 404, "The selected shelter was not found.");
      }

      shelterId = shelter._id;
    }

    const saved = await RouteRequest.create({
      user_id: req.user.id,
      shelter_id: shelterId,
      origin_latitude: originLat,
      origin_longitude: originLng,
      destination_latitude: destinationLat,
      destination_longitude: destinationLng,
    });

    return res.status(201).json({
      message: "Route request saved.",
      id: String(saved._id),
    });
  }),
);

// --------------------------------------------------
// 13. GET SAVED ROUTES
// Users see their own routes.
// Admins see all saved routes.
// --------------------------------------------------

app.get(
  "/api/routes",
  authenticate,
  asyncHandler(async (req, res) => {
    const query = req.user.role === "admin" ? {} : { user_id: req.user.id };

    const rows = await RouteRequest.find(query)
      .populate("user_id", "name email")
      .populate("shelter_id", "name")
      .sort({ created_at: -1 })
      .lean();

    return res.json(rows);
  }),
);

// --------------------------------------------------
// 14. SERVE FRONTEND FILES
// index.html, style.css, main.js belong in public/.
// --------------------------------------------------

app.use(express.static(path.join(__dirname, "public")));

// Unknown API endpoints return JSON.
app.use("/api", (_req, res) => {
  return sendError(res, 404, "API endpoint not found.");
});

// --------------------------------------------------
// 15. ERROR HANDLING
// --------------------------------------------------

app.use((error, _req, res, _next) => {
  if (error?.type === "entity.parse.failed") {
    return sendError(res, 400, "Invalid JSON request body.");
  }

  if (error?.code === 11000) {
    return sendError(res, 409, "An account with this email already exists.");
  }

  if (error?.name === "ValidationError") {
    return sendError(res, 400, "The submitted data is invalid.");
  }

  console.error("Server error:", error.message);

  return sendError(res, 500, "An unexpected server error occurred.");
});

// --------------------------------------------------
// 16. CONNECT TO MONGODB AND START SERVER
// --------------------------------------------------

async function startServer() {
  try {
    await mongoose.connect(MONGODB_URI);

    console.log("MongoDB connected successfully.");

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`SafeRoute running on port ${PORT}`);
      console.log(`Website: http://localhost:${PORT}/`);
      console.log(`Health check: http://localhost:${PORT}/api/health`);
    });
  } catch (error) {
    console.error("MongoDB connection failed:", error.message);

    process.exit(1);
  }
}

startServer();
