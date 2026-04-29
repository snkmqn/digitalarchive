require("dotenv").config();
const { Client } = require("pg");
const { execSync } = require("child_process");

async function setup() {
    const dbName = "digitalarchivememory";

    const client = new Client({
        host: process.env.DB_HOST || "localhost",
        port: process.env.DB_PORT || 5432,
        user: process.env.DB_USER || "postgres",
        password: process.env.DB_PASSWORD,
        database: "postgres"
    });

    try {
        await client.connect();

        const check = await client.query(
            `SELECT 1 FROM pg_database WHERE datname = $1`,
            [dbName]
        );

        if (check.rowCount === 0) {
            await client.query(`CREATE DATABASE ${dbName}`);
            console.log("Database created.");
        } else {
            console.log("Database already exists.");
        }

        await client.end();

        console.log("Running migrations...");
        execSync("npx node-pg-migrate up", { stdio: "inherit" });

        console.log("Setup complete.");
    } catch (error) {
        console.error(error);
        process.exit(1);
    }
}

setup();