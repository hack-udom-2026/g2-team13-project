import express from "express";
import { createServer } from "node:http";
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";

const app = express();
app.use(express.json());

// ระบบสมาชิก: ยังเก็บในลิสต์ธรรมดา ยังไม่ใช้ฐานข้อมูล
const users = [];
const sessions = new Map();
let nextUserId = 1;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseCookies(req) {
  const jar = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name) jar[name] = rest.join("=");
  }
  return jar;
}

function currentUser(req) {
  const sessionId = parseCookies(req).session;
  if (!sessionId || !sessions.has(sessionId)) return null;
  return users.find((user) => user.id === sessions.get(sessionId)) || null;
}

app.post("/api/register", (req, res) => {
  const { username = "", email = "", password = "" } = req.body || {};
  const name = String(username).trim();
  const mail = String(email).trim().toLowerCase();

  if (!name) return res.status(400).json({ error: "กรอก Username ก่อนนะ" });
  if (!EMAIL_RE.test(mail)) return res.status(400).json({ error: "Email ไม่ถูกต้อง" });
  if (String(password).length < 6) return res.status(400).json({ error: "รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร" });
  if (users.some((user) => user.username.toLowerCase() === name.toLowerCase() || user.email === mail)) {
    return res.status(400).json({ error: "มีผู้ใช้ Username หรือ Email นี้ในระบบแล้ว" });
  }

  const user = { id: nextUserId++, username: name, email: mail, password: String(password) };
  users.push(user);
  res.status(201).json({ id: user.id, username: user.username, email: user.email });
});

app.post("/api/login", (req, res) => {
  const { identifier = "", password = "" } = req.body || {};
  const key = String(identifier).trim().toLowerCase();

  if (!key) return res.status(400).json({ error: "กรอก Username หรือ Email ก่อนนะ" });
  if (!password) return res.status(400).json({ error: "กรอกรหัสผ่านก่อนนะ" });

  const user = users.find((u) => u.username.toLowerCase() === key || u.email === key);
  if (!user || user.password !== password) {
    return res.status(401).json({ error: "Username, Email หรือรหัสผ่านไม่ถูกต้อง" });
  }

  const sessionId = crypto.randomUUID();
  sessions.set(sessionId, user.id);
  res.setHeader("Set-Cookie", `session=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`);
  res.json({ id: user.id, username: user.username, email: user.email });
});

app.get("/api/me", (req, res) => {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: "ยังไม่ได้เข้าสู่ระบบ" });
  res.json({ id: user.id, username: user.username, email: user.email });
});

app.post("/api/logout", (req, res) => {
  const sessionId = parseCookies(req).session;
  if (sessionId) sessions.delete(sessionId);
  res.setHeader("Set-Cookie", "session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
  res.json({ ok: true });
});

createServer(app).listen(8080);
export default httpServerHandler({ port: 8080 });
