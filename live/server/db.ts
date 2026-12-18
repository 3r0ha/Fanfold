import postgres, { type Notice } from "postgres";

if (!process.env.DATABASE_URL && !process.env.POSTGRES_PASSWORD)
  throw Error("Run npm run db first");
const pool = {
  max: 6,
  connect_timeout: 5,
  idle_timeout: 30,
  onnotice({ code }: Notice) {
    // Avoid logging values from SQL notices. Re-running migrations emits
    // duplicate_table for CREATE TABLE IF NOT EXISTS migrations.
    if (code !== "42P07") console.warn("PostgreSQL notice", code);
  },
};
export const sql = process.env.DATABASE_URL
  ? postgres(process.env.DATABASE_URL, pool)
  : postgres({
      ...pool,
      host: "127.0.0.1",
      port: 55439,
      user: "rescue",
      password: process.env.POSTGRES_PASSWORD,
      database: "rescue",
    });
