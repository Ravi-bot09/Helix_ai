const SERVICES = [
  "payment-service", "auth-service", "inventory-service",
  "notification-service", "api-gateway",
];
const PER_SERVICE = 800;
const POOL_SIZE = SERVICES.length * PER_SERVICE;
const DEMO_VERSION = "helix-playback-v1";
const MESSAGES = {
  info: [
    ["Request processed successfully", 200], ["Health check passed", 200],
    ["Cache refreshed", 200], ["Connection established", 200],
    ["Background task completed", 200], ["Response served from cache", 200],
  ],
  warn: [
    ["Response time exceeded 800ms", 200], ["Retrying failed request", 429],
    ["Connection pool nearing capacity", 429], ["Queue depth above threshold", 200],
  ],
  error: [
    ["Database connection timed out", 504], ["Unhandled request exception", 500],
    ["Upstream service unavailable", 503], ["Request deadline exceeded", 504],
  ],
};

// Stable synthetic data. Same IDs and contents on every deployment.
function buildDemoPool() {
  let state = 177031;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const start = Date.UTC(2026, 8, 22, 10, 0, 0);
  return Array.from({ length: POOL_SIZE }, (_, i) => {
    const agentname = SERVICES[i % SERVICES.length];
    const roll = random();
    const level = roll < 0.76 ? "info" : roll < 0.94 ? "warn" : "error";
    const choices = MESSAGES[level];
    const [message, statusCode] = choices[Math.floor(random() * choices.length)];
    const latencyMs = level === "info" ? 35 + Math.floor(random() * 360)
      : level === "warn" ? 810 + Math.floor(random() * 650)
      : 120 + Math.floor(random() * 1900);
    const createdAt = new Date(start + i * 2000);
    return {
      _id: `${DEMO_VERSION}-${i.toString().padStart(4, "0")}`,
      tenantId: "demo-tenant",
      version: DEMO_VERSION,
      agentname, level, message,
      meta: { latencyMs, statusCode },
      createdAt, updatedAt: createdAt,
    };
  });
}

module.exports = { SERVICES, PER_SERVICE, POOL_SIZE, DEMO_VERSION, buildDemoPool };
