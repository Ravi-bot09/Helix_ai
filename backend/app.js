require("dotenv").config({ path: "./config/config.env" });

const express = require("express");
const cors = require("cors");
const incidentRouter = require("./routes/api");

const app = express();

app.use(cors({
    origin: [
        "http://localhost:5173",
        process.env.FRONTEND_URL
    ].filter(Boolean)
}));

app.use(express.json());

app.use((req, res, next) => {
    console.log("REQUEST:", req.method, req.url);
    next();
});

app.get("/", (req, res) => {
    res.json({
        message: "Helix AI Backend is running"
    });
});

app.get("/health", (req, res) => {
    res.status(200).json({ status: "OK" });
});

app.use("/api", incidentRouter);

module.exports = app;