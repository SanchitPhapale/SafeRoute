/* =========================================================
   SAFEROUTE — MAIN JAVASCRIPT
   Combines auth.js, dashboard.js, the supplied admin.js
   functionality, and map/routing behavior in one file.

   Requires:
   - A backend at API_BASE with the documented endpoints
   - Leaflet loaded before this script
   - The HTML IDs used in the combined index.html
   ========================================================= */

(() => {
  "use strict";

  /* Change this URL when deploying the backend. */
  const API_BASE = "http://localhost:3000/api";
  const ROUTING_BASE = "https://router.project-osrm.org/route/v1/driving";

  const STORAGE_TOKEN = "safeRouteToken";
  const STORAGE_USER = "safeRouteUser";

  let map = null;
  let userMarker = null;
  let routeLayer = null;
  let userLocation = null;
  let shelters = [];
  let emergencies = [];
  const shelterMarkers = [];
  const emergencyMarkers = [];

  /* ---------------- Shared helpers ---------------- */

  function readUser() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_USER) || "null");
    } catch {
      return null;
    }
  }

  function getToken() {
    return localStorage.getItem(STORAGE_TOKEN);
  }

  function showMessage(elementOrId, text, type = "info") {
    const box =
      typeof elementOrId === "string"
        ? document.getElementById(elementOrId)
        : elementOrId;

    if (!box) return;

    box.textContent = text;
    box.className =
      "message" +
      (type === "error" ? " error" : type === "success" ? " success" : "");
    box.classList.remove("hidden");
    box.setAttribute("role", type === "error" ? "alert" : "status");
  }

  async function apiRequest(path, options = {}) {
    const headers = {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      ...(options.headers || {}),
    };

    let response;

    try {
      response = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers,
      });
    } catch {
      throw new Error(
        "Cannot connect to the SafeRoute backend. Start the Node.js server and try again.",
      );
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(data.message || `Request failed (${response.status}).`);
    }

    return data;
  }

  function safeNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function validCoordinates(item) {
    const latitude = safeNumber(item.latitude);
    const longitude = safeNumber(item.longitude);

    return (
      latitude !== null &&
      longitude !== null &&
      latitude >= -90 &&
      latitude <= 90 &&
      longitude >= -180 &&
      longitude <= 180
    );
  }

  function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  /* ---------------- Navigation and page visibility ---------------- */

  function updatePageVisibility() {
    const pageIds = [
      "home",
      "route",
      "emergency",
      "about",
      "login",
      "register",
    ];
    const currentId = window.location.hash.replace(/^#/, "");
    const activeId = pageIds.includes(currentId) ? currentId : "home";

    pageIds.forEach((id) => {
      const section = document.getElementById(id);
      if (!section) return;

      section.classList.toggle("active-page", id === activeId);
      section.setAttribute("aria-hidden", id === activeId ? "false" : "true");
    });

    if (activeId === "route") {
      initializeMap();
      window.setTimeout(() => {
        if (map) map.invalidateSize();
      }, 100);
      loadMapData();
    }

    if (activeId === "emergency") {
      loadEmergencyPoints();
    }
  }

  window.addEventListener("hashchange", updatePageVisibility);

  /* ---------------- Login and registration ---------------- */

  async function handleLogin(event) {
    event.preventDefault();

    const form = event.currentTarget;
    const email =
      document.getElementById("loginEmail")?.value.trim() ||
      document.getElementById("email")?.value.trim() ||
      "";
    const password =
      document.getElementById("loginPassword")?.value ||
      document.getElementById("password")?.value ||
      "";

    const messageBox =
      document.getElementById("loginMessage") ||
      document.getElementById("message");

    try {
      const data = await apiRequest("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });

      if (!data.token || !data.user) {
        throw new Error(
          "The server response did not include a login token and user.",
        );
      }

      localStorage.setItem(STORAGE_TOKEN, data.token);
      localStorage.setItem(STORAGE_USER, JSON.stringify(data.user));

      showMessage(
        messageBox,
        "Login successful. Opening your dashboard…",
        "success",
      );

      // The supplied combined HTML has no dashboard section.
      // Admin users can use an admin page if one exists; others go home.
      window.setTimeout(() => {
        if (data.user.role === "admin" && document.getElementById("admin")) {
          window.location.hash = "#admin";
        } else {
          window.location.hash = "#home";
        }
      }, 350);
    } catch (error) {
      showMessage(messageBox, error.message, "error");
    }

    void form;
  }

  async function handleRegister(event) {
    event.preventDefault();

    const name =
      document.getElementById("registerName")?.value.trim() ||
      document.getElementById("name")?.value.trim() ||
      "";
    const email =
      document.getElementById("registerEmail")?.value.trim() ||
      document.getElementById("email")?.value.trim() ||
      "";
    const password =
      document.getElementById("registerPassword")?.value ||
      document.getElementById("password")?.value ||
      "";

    const form = event.currentTarget;
    const messageBox =
      document.getElementById("registerMessage") ||
      document.getElementById("message");

    try {
      const data = await apiRequest("/auth/register", {
        method: "POST",
        body: JSON.stringify({ name, email, password }),
      });

      showMessage(
        messageBox,
        data.message || "Registration successful. Please log in.",
        "success",
      );
      form.reset();
    } catch (error) {
      showMessage(messageBox, error.message, "error");
    }
  }

  const loginForm = document.getElementById("loginForm");
  if (loginForm) loginForm.addEventListener("submit", handleLogin);

  const registerForm = document.getElementById("registerForm");
  if (registerForm) registerForm.addEventListener("submit", handleRegister);

  /* ---------------- Logout and user display ---------------- */

  function logout(event) {
    if (event) event.preventDefault();
    localStorage.removeItem(STORAGE_TOKEN);
    localStorage.removeItem(STORAGE_USER);
    window.location.hash = "#home";
    updatePageVisibility();
  }

  document
    .querySelectorAll("#logoutLink, [data-action='logout']")
    .forEach((link) => {
      link.addEventListener("click", logout);
    });

  const welcomeTitle = document.getElementById("welcomeTitle");
  if (welcomeTitle) {
    const user = readUser();
    welcomeTitle.textContent = user
      ? `Welcome, ${user.name || "user"}`
      : "Welcome to your dashboard";
  }

  /* ---------------- Emergency points list ---------------- */

  function renderEmergencyCards(items) {
    const target = document.getElementById("emergencyCards");
    if (!target) return;

    target.replaceChildren();

    if (!Array.isArray(items) || items.length === 0) {
      target.textContent = "No emergency points have been added.";
      return;
    }

    items.forEach((item) => {
      const card = makeElement("article", "list-item");
      const title = makeElement("strong", "", item.title || "Emergency point");
      const description = makeElement(
        "p",
        "",
        item.description || "No description provided.",
      );
      const coordinates = makeElement(
        "p",
        "",
        validCoordinates(item)
          ? `Coordinates: ${item.latitude}, ${item.longitude}`
          : "Coordinates unavailable",
      );

      card.append(title, description, coordinates);
      target.appendChild(card);
    });
  }

  async function loadEmergencyPoints() {
    const target = document.getElementById("emergencyCards");
    if (!target) return;

    target.textContent = "Loading emergency points…";

    try {
      const items = await apiRequest("/emergencies");
      emergencies = Array.isArray(items) ? items : [];
      renderEmergencyCards(emergencies);
    } catch (error) {
      target.textContent = error.message;
      showMessage("emergencyMessage", error.message, "error");
    }
  }

  /* ---------------- Leaflet map initialization ---------------- */

  function initializeMap() {
    const mapElement = document.getElementById("map");
    if (!mapElement || map) return;

    if (!window.L) {
      showMessage(
        "routeMessage",
        "The map library did not load. Check your internet connection.",
        "error",
      );
      return;
    }

    map = L.map(mapElement).setView([19.7515, 75.7139], 6);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
  }

  function clearMarkers(markerCollection) {
    markerCollection.forEach((marker) => {
      if (map && map.hasLayer(marker)) map.removeLayer(marker);
    });
    markerCollection.length = 0;
  }

  function addShelterMarkers(items) {
    if (!map) return;
    clearMarkers(shelterMarkers);

    items.forEach((item) => {
      if (!validCoordinates(item)) return;

      const marker = L.marker([Number(item.latitude), Number(item.longitude)])
        .addTo(map)
        .bindPopup(
          `<strong>${escapeHTML(item.name || "Shelter")}</strong><br>${escapeHTML(item.address || "Address not provided")}`,
        );

      shelterMarkers.push(marker);
    });
  }

  function addEmergencyMarkers(items) {
    if (!map) return;
    clearMarkers(emergencyMarkers);

    items.forEach((item) => {
      if (!validCoordinates(item)) return;

      const marker = L.circleMarker(
        [Number(item.latitude), Number(item.longitude)],
        {
          radius: 7,
          color: "#c0392b",
          fillColor: "#ef4444",
          fillOpacity: 0.85,
          weight: 2,
        },
      )
        .addTo(map)
        .bindPopup(
          `<strong>${escapeHTML(item.title || "Emergency point")}</strong><br>${escapeHTML(item.description || "No description provided")}`,
        );

      emergencyMarkers.push(marker);
    });
  }

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, (character) => {
      const replacements = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      };
      return replacements[character];
    });
  }

  function renderShelterSelect(items) {
    const select = document.getElementById("shelterSelect");
    if (!select) return;

    const previousValue = select.value;
    select.replaceChildren(new Option("Select a shelter", ""));

    items.forEach((item, index) => {
      if (!validCoordinates(item)) return;

      const option = new Option(
        `${item.name || `Shelter ${index + 1}`}${item.address ? ` — ${item.address}` : ""}`,
        String(item.id ?? item._id ?? index),
      );

      select.add(option);
    });

    if ([...select.options].some((option) => option.value === previousValue)) {
      select.value = previousValue;
    }
  }

  function renderShelterList(items) {
    const target = document.getElementById("shelterList");
    if (!target) return;

    target.replaceChildren();

    if (!items.length) {
      target.appendChild(
        makeElement("p", "small-text", "No listed shelters found."),
      );
      return;
    }

    items.forEach((item) => {
      const entry = makeElement("div", "list-item");
      entry.appendChild(makeElement("strong", "", item.name || "Shelter"));
      entry.appendChild(
        makeElement("p", "", item.address || "Address not provided"),
      );
      entry.appendChild(
        makeElement(
          "p",
          "",
          validCoordinates(item)
            ? `${item.latitude}, ${item.longitude}`
            : "Coordinates unavailable",
        ),
      );
      target.appendChild(entry);
    });
  }

  function renderEmergencyList(items) {
    const target = document.getElementById("emergencyList");
    if (!target) return;

    target.replaceChildren();

    if (!items.length) {
      target.appendChild(
        makeElement("p", "small-text", "No emergency points found."),
      );
      return;
    }

    items.forEach((item) => {
      const entry = makeElement("div", "list-item");
      entry.appendChild(
        makeElement("strong", "", item.title || "Emergency point"),
      );
      entry.appendChild(
        makeElement("p", "", item.description || "No description provided."),
      );
      target.appendChild(entry);
    });
  }

  async function loadMapData() {
    if (!document.getElementById("map")) return;
    initializeMap();
    if (!map) return;

    const message = document.getElementById("routeMessage");
    if (message) {
      showMessage(message, "Loading shelter and emergency locations…");
    }

    try {
      const [shelterData, emergencyData] = await Promise.all([
        apiRequest("/shelters"),
        apiRequest("/emergencies"),
      ]);

      shelters = Array.isArray(shelterData) ? shelterData : [];
      emergencies = Array.isArray(emergencyData) ? emergencyData : [];

      addShelterMarkers(shelters);
      addEmergencyMarkers(emergencies);
      renderShelterSelect(shelters);
      renderShelterList(shelters);
      renderEmergencyList(emergencies);

      showMessage(
        message,
        `Loaded ${shelters.length} shelter(s) and ${emergencies.length} emergency point(s).`,
      );

      const points = [
        ...shelters.filter(validCoordinates),
        ...emergencies.filter(validCoordinates),
      ].map((item) => [Number(item.latitude), Number(item.longitude)]);

      if (points.length) {
        map.fitBounds(L.latLngBounds(points).pad(0.15), {
          maxZoom: 13,
        });
      }
    } catch (error) {
      showMessage("routeMessage", error.message, "error");
      renderShelterList([]);
      renderEmergencyList([]);
    }
  }

  /* ---------------- Current location ---------------- */

  function locateUser() {
    if (!navigator.geolocation) {
      showMessage(
        "routeMessage",
        "Geolocation is not supported by this browser.",
        "error",
      );
      return;
    }

    showMessage("routeMessage", "Requesting your current location…");

    navigator.geolocation.getCurrentPosition(
      (position) => {
        userLocation = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        };

        initializeMap();
        if (!map) return;

        const coordinates = [userLocation.latitude, userLocation.longitude];

        if (userMarker) map.removeLayer(userMarker);

        userMarker = L.marker(coordinates)
          .addTo(map)
          .bindPopup("Your current location")
          .openPopup();

        map.setView(coordinates, 14);

        showMessage(
          "routeMessage",
          "Your location is ready. Choose a shelter to request a suggested route.",
          "success",
        );
      },
      (error) => {
        const messages = {
          1: "Location permission was denied. Allow location access in your browser settings.",
          2: "Your current location could not be determined.",
          3: "Location request timed out. Please try again.",
        };

        showMessage(
          "routeMessage",
          messages[error.code] || "Unable to get your location.",
          "error",
        );
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 60000,
      },
    );
  }

  const locateButton = document.getElementById("locateBtn");
  if (locateButton) {
    locateButton.addEventListener("click", locateUser);
  }

  /* ---------------- Suggested route using OSRM demo service ---------------- */

  async function findSuggestedRoute() {
    const select = document.getElementById("shelterSelect");
    const selectedId = select?.value;

    if (!userLocation) {
      showMessage(
        "routeMessage",
        "First select “Use my current location”.",
        "error",
      );
      return;
    }

    if (!selectedId) {
      showMessage(
        "routeMessage",
        "Please select a destination shelter.",
        "error",
      );
      return;
    }

    const shelter = shelters.find(
      (item, index) => String(item.id ?? item._id ?? index) === selectedId,
    );

    if (!shelter || !validCoordinates(shelter)) {
      showMessage(
        "routeMessage",
        "The selected shelter has no valid coordinates.",
        "error",
      );
      return;
    }

    const button = document.getElementById("routeBtn");
    if (button) button.disabled = true;

    try {
      showMessage("routeMessage", "Requesting a suggested driving route…");

      const start = `${userLocation.longitude},${userLocation.latitude}`;

      const end = `${Number(shelter.longitude)},${Number(shelter.latitude)}`;

      const url = `${ROUTING_BASE}/${start};${end}?overview=full&geometries=geojson&steps=true`;

      let response;

      try {
        response = await fetch(url);
      } catch {
        throw new Error(
          "The routing service could not be reached. Please try again later.",
        );
      }

      const data = await response.json().catch(() => ({}));

      if (!response.ok || data.code !== "Ok" || !data.routes?.length) {
        throw new Error("No route was returned for this destination.");
      }

      if (routeLayer) map.removeLayer(routeLayer);

      const coordinates = data.routes[0].geometry.coordinates.map(
        ([longitude, latitude]) => [latitude, longitude],
      );

      routeLayer = L.polyline(coordinates, {
        color: "#2563eb",
        weight: 5,
        opacity: 0.85,
      }).addTo(map);

      map.fitBounds(routeLayer.getBounds().pad(0.15));

      const distanceKm = (data.routes[0].distance / 1000).toFixed(1);

      const durationMinutes = Math.round(data.routes[0].duration / 60);

      showMessage(
        "routeMessage",
        `Suggested route: ${distanceKm} km, approximately ${durationMinutes} minutes. This is a demo route; verify conditions and follow official emergency instructions.`,
        "success",
      );
    } catch (error) {
      showMessage("routeMessage", error.message, "error");
    } finally {
      if (button) button.disabled = false;
    }
  }

  const routeButton = document.getElementById("routeBtn");
  if (routeButton) {
    routeButton.addEventListener("click", findSuggestedRoute);
  }

  const clearRouteButton = document.getElementById("clearRouteBtn");

  if (clearRouteButton) {
    clearRouteButton.addEventListener("click", () => {
      if (routeLayer && map) {
        map.removeLayer(routeLayer);
        routeLayer = null;
      }

      showMessage("routeMessage", "Suggested route cleared.");
    });
  }

  /* ---------------- Optional admin page/forms ----------------
     The supplied combined HTML does not include the admin page.
     These handlers activate only if the relevant elements exist. */

  function showAdminMessage(text, type = "info") {
    showMessage("adminMessage", text, type);
  }

  function renderAdminList(targetId, items, type) {
    const target = document.getElementById(targetId);
    if (!target) return;

    target.replaceChildren();

    if (!items.length) {
      target.textContent = `No ${type} records found.`;
      return;
    }

    items.forEach((item) => {
      const card = makeElement("div", "list-item");
      const title = type === "shelter" ? item.name : item.title;
      const details =
        type === "shelter" ? item.address || "" : item.description || "";

      card.textContent = `${title || type} — ${details} (${item.latitude}, ${item.longitude})`;

      target.appendChild(card);
    });
  }

  async function loadAdminLists() {
    try {
      const [shelterData, emergencyData] = await Promise.all([
        apiRequest("/shelters"),
        apiRequest("/emergencies"),
      ]);

      renderAdminList(
        "adminShelters",
        Array.isArray(shelterData) ? shelterData : [],
        "shelter",
      );

      renderAdminList(
        "adminEmergencies",
        Array.isArray(emergencyData) ? emergencyData : [],
        "emergency",
      );
    } catch (error) {
      showAdminMessage(error.message, "error");
    }
  }

  function setupAdminForm(formId, fields, endpoint, successText) {
    const form = document.getElementById(formId);
    if (!form) return;

    form.addEventListener("submit", async (event) => {
      event.preventDefault();

      const user = readUser();

      if (!getToken() || user?.role !== "admin") {
        showAdminMessage(
          "Admin access required. Log in with an administrator account.",
          "error",
        );
        return;
      }

      const payload = {};

      fields.forEach((field) => {
        const element = document.getElementById(field.id);
        if (!element) return;

        payload[field.key] = field.numeric
          ? Number(element.value)
          : element.value.trim();
      });

      try {
        await apiRequest(endpoint, {
          method: "POST",
          body: JSON.stringify(payload),
        });

        showAdminMessage(successText, "success");
        form.reset();
        await loadAdminLists();
      } catch (error) {
        showAdminMessage(error.message, "error");
      }
    });
  }

  setupAdminForm(
    "shelterForm",
    [
      { id: "shelterName", key: "name" },
      { id: "shelterAddress", key: "address" },
      { id: "shelterLat", key: "latitude", numeric: true },
      { id: "shelterLng", key: "longitude", numeric: true },
    ],
    "/shelters",
    "Shelter added.",
  );

  setupAdminForm(
    "emergencyForm",
    [
      { id: "emergencyTitle", key: "title" },
      { id: "emergencyDescription", key: "description" },
      { id: "emergencyLat", key: "latitude", numeric: true },
      { id: "emergencyLng", key: "longitude", numeric: true },
    ],
    "/emergencies",
    "Emergency point added.",
  );

  const adminUser = readUser();

  if (
    document.getElementById("adminMessage") &&
    (!getToken() || adminUser?.role !== "admin")
  ) {
    showAdminMessage(
      "Admin access required. Log in with an administrator account.",
      "error",
    );

    document
      .querySelectorAll(
        "#admin form button, #admin form input, #admin form textarea",
      )
      .forEach((element) => {
        element.disabled = true;
      });
  } else if (document.getElementById("adminMessage")) {
    loadAdminLists();
  }

  /* ---------------- Initial page setup ---------------- */

  updatePageVisibility();
})();
