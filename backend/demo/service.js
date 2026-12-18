const mongoose = require("mongoose");
const { SERVICES, POOL_SIZE, DEMO_VERSION, buildDemoPool } = require("./pool");

const schema = new mongoose.Schema({
  _id: String,
  tenantId: String,
  version: String,
  agentname: String,
  level: String,
  message: String,
  meta: { latencyMs: Number, statusCode: Number },
  createdAt: Date,
  updatedAt: Date,
}, { collection: "helix_demo_logs", versionKey: false });
schema.index({ version: 1, agentname: 1 });

const DemoLog = mongoose.model("DemoLog", schema);

// Seed lazily on first demo request. No changes to the existing Log collection.
// Share initialization among concurrent requests in the same Node process.
let initialization;
function ensureDemoPool() {
  if (!initialization) {
    initialization = (async () => {
      const count = await DemoLog.countDocuments({ version: DEMO_VERSION });
      if (count !== POOL_SIZE) {
        const records = buildDemoPool();
        for (let i = 0; i < records.length; i += 500) {
          const batch = records.slice(i, i + 500);
          try {
            await DemoLog.bulkWrite(batch.map(doc => ({
              updateOne: { filter: { _id: doc._id }, update: { $setOnInsert: doc }, upsert: true },
            })), { ordered: false });
          } catch (error) {
            // Concurrent service starts can race on identical unique IDs.
            if (error.code !== 11000 ||
                (error.writeErrors?.length && error.writeErrors.some(e => e.code !== 11000))) throw error;
          }
        }
      }
      const seeded = await DemoLog.countDocuments({ version: DEMO_VERSION });
      if (seeded !== POOL_SIZE) throw new Error(`Unexpected demo pool size: ${seeded}`);
      return seeded;
    })().catch(error => {
      initialization = undefined;
      throw error;
    });
  }
  return initialization;
}

async function readDemoSnapshot() {
  const poolSize = await ensureDemoPool();
  const samples = await Promise.all(SERVICES.map(agentname => DemoLog.aggregate([
    { $match: { version: DEMO_VERSION, agentname } },
    { $sample: { size: 1 } },
    { $project: { version: 0 } },
  ])));
  return {
    mode: "demo",
    poolSize,
    total: poolSize,
    services: SERVICES,
    count: samples.flat().length,
    logs: samples.flat(),
    sampledAt: new Date().toISOString(),
  };
}
module.exports = { readDemoSnapshot, ensureDemoPool, DemoLog };
