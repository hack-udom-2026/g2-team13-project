import express from "express";
import { createServer } from "node:http";
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";

const app = express();
app.use(express.json());

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseCookies(req) {
  const jar = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name) jar[name] = rest.join("=");
  }
  return jar;
}

async function currentUser(req) {
  const sessionId = parseCookies(req).session;
  if (!sessionId) return null;

  const session = await env.DB.prepare(
    "SELECT u.id, u.username, u.email, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?"
  ).bind(sessionId).first();
  if (!session) return null;

  if (session.expires_at < Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sessionId).run();
    return null;
  }
  return { id: session.id, username: session.username, email: session.email };
}

app.post("/api/register", async (req, res) => {
  const { username = "", email = "", password = "" } = req.body || {};
  const name = String(username).trim();
  const mail = String(email).trim().toLowerCase();

  if (!name) return res.status(400).json({ error: "กรอก Username ก่อนนะ" });
  if (!EMAIL_RE.test(mail)) return res.status(400).json({ error: "Email ไม่ถูกต้อง" });
  if (String(password).length < 6) return res.status(400).json({ error: "รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร" });

  await ensureDb();
  const existing = await env.DB.prepare(
    "SELECT id FROM users WHERE lower(username) = ? OR email = ?"
  ).bind(name.toLowerCase(), mail).first();
  if (existing) {
    return res.status(400).json({ error: "มีผู้ใช้ Username หรือ Email นี้ในระบบแล้ว" });
  }

  const user = await env.DB.prepare(
    "INSERT INTO users (username, email, password) VALUES (?, ?, ?) RETURNING id, username, email"
  ).bind(name, mail, String(password)).first();
  res.status(201).json(user);
});

app.post("/api/login", async (req, res) => {
  const { identifier = "", password = "" } = req.body || {};
  const key = String(identifier).trim().toLowerCase();

  if (!key) return res.status(400).json({ error: "กรอก Username หรือ Email ก่อนนะ" });
  if (!password) return res.status(400).json({ error: "กรอกรหัสผ่านก่อนนะ" });

  await ensureDb();
  const user = await env.DB.prepare(
    "SELECT * FROM users WHERE lower(username) = ? OR email = ?"
  ).bind(key, key).first();
  if (!user || user.password !== String(password)) {
    return res.status(401).json({ error: "Username, Email หรือรหัสผ่านไม่ถูกต้อง" });
  }

  const sessionId = crypto.randomUUID();
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  await env.DB.prepare(
    "INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)"
  ).bind(sessionId, user.id, expiresAt).run();
  res.setHeader("Set-Cookie", `session=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`);
  res.json({ id: user.id, username: user.username, email: user.email });
});

app.get("/api/me", async (req, res) => {
  await ensureDb();
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: "ยังไม่ได้เข้าสู่ระบบ" });
  res.json({ id: user.id, username: user.username, email: user.email });
});

app.post("/api/logout", async (req, res) => {
  await ensureDb();
  const sessionId = parseCookies(req).session;
  if (sessionId) await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sessionId).run();
  res.setHeader("Set-Cookie", "session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
  res.json({ ok: true });
});

// ข้อมูลตั้งต้นสำหรับใส่ลงฐานข้อมูล D1 ครั้งแรก (image_url เปลี่ยนเป็นภาพจริงได้ทีหลัง)
const speciesSeed = [
  { id: 1, name: "บัวหลวง", sci: "Nelumbo nucifera", category: "plant", image: "images/plant-lotus.svg", habitat: "แหล่งน้ำจืด", description: "พืชน้ำล้มลุกที่มีเหง้าอยู่ใต้ดิน ดอกมีสีชมพูหรือขาวและมีกลิ่นหอม พบได้ทั่วไปตามบึงและหนองน้ำ และเป็นดอกไม้ประจำชาติไทย" },
  { id: 2, name: "ทานตะวัน", sci: "Helianthus annuus", category: "plant", image: "images/plant-sunflower.svg", habitat: "ทุ่งโล่ง", description: "ไม้ล้มลุกที่มีดอกสีเหลืองขนาดใหญ่ หันหน้าเข้าหาแสงอาทิตย์ เมล็ดสามารถนำไปสกัดน้ำมันและรับประทานได้ ชอบแสงแดดจัด" },
  { id: 3, name: "แคคตัส", sci: "Cactaceae", category: "plant", image: "images/plant-cactus.svg", habitat: "ทะเลทราย", description: "พืชอวบน้ำที่กักเก็บน้ำไว้ในลำต้น ปรับตัวให้อยู่รอดในพื้นที่แห้งแล้งได้ดี มักมีหนามแหลมและออกดอกสีสันสวยงาม" },
  { id: 4, name: "ช้างเอเชีย", sci: "Elephas maximus", category: "animal", image: "images/animal-elephant.svg", habitat: "ป่าเขตร้อน", description: "สัตว์บกขนาดใหญ่ที่สุดในเอเชีย อาศัยอยู่เป็นฝูงในป่าเขตร้อน กินพืชเป็นอาหาร และใช้งวงสำหรับหายใจ ดมกลิ่น และหยิบจับสิ่งของ" },
  { id: 5, name: "นกเงือก", sci: "Bucerotidae", category: "animal", image: "images/animal-hornbill.svg", habitat: "ป่าดิบชื้น", description: "นกป่าขนาดใหญ่ที่มีจะงอยปากโค้งยาวและโหนกบนปาก ช่วยกระจายเมล็ดพันธุ์พืช และเป็นตัวชี้วัดความสมบูรณ์ของป่าไม้" },
  { id: 6, name: "ปลาการ์ตูน", sci: "Amphiprioninae", category: "animal", image: "images/animal-clownfish.svg", habitat: "แนวปะการัง", description: "ปลาทะเลขนาดเล็กสีสันสดใส อาศัยอยู่ร่วมกับดอกไม้ทะเลแบบพึ่งพากัน ช่วยป้องกันตัวจากผู้ล่า และทนพิษของดอกไม้ทะเลได้" },
  { id: 7, name: "กล้วยไม้", sci: "Orchidaceae", category: "plant", image: "images/plant-orchid.svg", habitat: "ป่าดิบชื้น", description: "ไม้ดอกที่มีรูปร่างและสีสันหลากหลาย มักขึ้นอยู่บนต้นไม้ในป่าดิบชื้น และเป็นพืชเศรษฐกิจที่สำคัญของไทย" },
  { id: 8, name: "ทิวลิป", sci: "Tulipa", category: "plant", image: "images/plant-tulip.svg", habitat: "ทุ่งโล่ง", description: "ไม้ดอกหัวใต้ดินที่ออกดอกในฤดูใบไม้ผลิ ดอกมีรูปทรงถ้วยและสีสันสดใส นิยมปลูกเป็นไม้ประดับในเขตอากาศหนาว" },
  { id: 9, name: "กุหลาบ", sci: "Rosa", category: "plant", image: "images/plant-rose.svg", habitat: "ทุ่งโล่ง", description: "ไม้พุ่มมีหนามที่มีดอกสวยงามและมีกลิ่นหอม นิยมปลูกเป็นไม้ประดับและใช้ในอุตสาหกรรมน้ำหอม" },
  { id: 10, name: "ต้นสัก", sci: "Tectona grandis", category: "plant", image: "images/plant-teak.svg", habitat: "ป่าเขตร้อน", description: "ไม้ยืนต้นขนาดใหญ่ที่มีเนื้อไม้แข็งแรงและทนทาน ใบใหญ่ร่วงในฤดูแล้ง เป็นไม้เศรษฐกิจสำคัญของประเทศไทย" },
  { id: 11, name: "ไผ่", sci: "Bambusoideae", category: "plant", image: "images/plant-bamboo.svg", habitat: "ป่าดิบชื้น", description: "พืชในวงศ์หญ้าที่มีลำต้นกลวงและข้อชัดเจน เจริญเติบโตรวดเร็ว ใช้ทำเฟอร์นิเจอร์และอาหารได้หลากหลาย" },
  { id: 12, name: "เฟิร์น", sci: "Polypodiopsida", category: "plant", image: "images/plant-fern.svg", habitat: "ป่าดิบชื้น", description: "พืชไม่มีดอกที่ขยายพันธุ์ด้วยสปอร์ ชอบความชื้นสูง มักพบขึ้นใต้ร่มไม้ในป่าดิบและบนต้นไม้ใหญ่" },
  { id: 13, name: "มะม่วง", sci: "Mangifera indica", category: "plant", image: "images/plant-mango.svg", habitat: "ทุ่งโล่ง", description: "ไม้ผลเมืองร้อนที่ให้ผลรสหวานอมเปรี้ยว ใบอ่อนมีสีแดงเรื่อ เป็นผลไม้เศรษฐกิจที่ปลูกกันทั่วเอเชียตะวันออกเฉียงใต้" },
  { id: 14, name: "มอส", sci: "Bryophyta", category: "plant", image: "images/plant-moss.svg", habitat: "พื้นที่ชุ่มน้ำ", description: "พืชขนาดเล็กที่ไม่มีระบบท่อลำเลียง ขึ้นเป็นแผ่นหนาในที่ชื้น ช่วยอุ้มน้ำและป้องกันการพังทลายของหน้าดิน" },
  { id: 15, name: "ต้นโกงกาง", sci: "Rhizophora", category: "plant", image: "images/plant-mangrove.svg", habitat: "ป่าชายเลน", description: "ไม้ยืนต้นที่ขึ้นในป่าชายเลน มีรากค้ำจุนเหนือน้ำช่วยยึดดินและเป็นแหล่งอนุบาลสัตว์ทะเล" },
  { id: 16, name: "เสือโคร่ง", sci: "Panthera tigris", category: "animal", image: "images/animal-tiger.svg", habitat: "ป่าเขตร้อน", description: "เสือขนาดใหญ่มีลายพาดกลอนสีดำบนลำตัวสีส้ม เป็นผู้ล่าอันดับสูงในระบบนิเวศป่าไม้ และเป็นสัตว์สงวนของไทย" },
  { id: 17, name: "หมีแพนด้า", sci: "Ailuropoda melanoleuca", category: "animal", image: "images/animal-panda.svg", habitat: "ป่าดิบชื้น", description: "หมีที่กินไผ่เป็นอาหารหลัก มีขนสีขาวดำโดดเด่นบริเวณดวงตาและหู อาศัยอยู่ในป่าบนภูเขาของจีน" },
  { id: 18, name: "เพนกวิน", sci: "Spheniscidae", category: "animal", image: "images/animal-penguin.svg", habitat: "ขั้วโลก", description: "นกที่ว่ายน้ำเก่งแต่บินไม่ได้ อาศัยอยู่ในซีกโลกใต้ ส่วนใหญ่พบที่ขั้วโลกใต้ อาหารหลักคือปลาและคริลล์" },
  { id: 19, name: "เต่าทะเล", sci: "Cheloniidae", category: "animal", image: "images/animal-turtle.svg", habitat: "มหาสมุทร", description: "สัตว์เลื้อยคลานทะเลที่ว่ายน้ำด้วยขาหน้าทรงพาย ขึ้นวางไข่บนชายหาด และมีบทบาท menjagaแนวปะการังและหญ้าทะเล" },
  { id: 20, name: "ผีเสื้อ", sci: "Lepidoptera", category: "animal", image: "images/animal-butterfly.svg", habitat: "ทุ่งโล่ง", description: "แมลงที่มีปีกสวยงามและหนวดคู่ ช่วยผสมเกสรให้พืชดอก และเป็นตัวชี้วัดความสมบูรณ์ของระบบนิเวศ" },
  { id: 21, name: "ปลาวาฬ", sci: "Cetacea", category: "animal", image: "images/animal-whale.svg", habitat: "มหาสมุทร", description: "สัตว์เลี้ยงลูกด้วยนมขนาดใหญ่ที่อาศัยในทะเล หายใจด้วยปอด และอพยพระยะไกลเพื่อหาอาหารและผสมพันธุ์" },
  { id: 22, name: "กวาง", sci: "Cervidae", category: "animal", image: "images/animal-deer.svg", habitat: "ป่าเขตร้อน", description: "สัตว์เลี้ยงลูกด้วยนมที่กินพืชเป็นอาหาร ตัวผู้มักมีเขาซึ่งงอกใหม่ทุกปี ช่วยกระจายเมล็ดพันธุ์ในป่า" },
  { id: 23, name: "นกฮูก", sci: "Strigiformes", category: "animal", image: "images/animal-owl.svg", habitat: "ป่าเขตร้อน", description: "นกที่ออกล่ากลางคืน มีดวงตากลมใหญ่และหันคอได้กว้าง อาหารหลักคือหนูและสัตว์เล็ก ช่วยควบคุมประชากรศัตรูพืช" },
  { id: 24, name: "จระเข้", sci: "Crocodylidae", category: "animal", image: "images/animal-crocodile.svg", habitat: "พื้นที่ชุ่มน้ำ", description: "สัตว์เลื้อยคลานกึ่งน้ำกึ่งบกที่ปรับตัวเข้ากับแหล่งน้ำจืดและน้ำกร่อย เป็นนักล่าที่สำคัญและมีอายุยืนยาวมาก" },
  { id: 25, name: "จำปี", sci: "Magnolia champaca", category: "plant", image: "images/plant-champaca.svg", habitat: "ป่าดิบชื้น", description: "ไม้ยืนต้นขนาดกลางที่มีดอกสีเหลืองอมเขียวและมีกลิ่นหอมแรง นิยมปลูกเป็นไม้มงคลและใช้กลั่นน้ำหอม" },
  { id: 26, name: "ราชพฤกษ์", sci: "Cassia fistula", category: "plant", image: "images/plant-cassia.svg", habitat: "ป่าเขตร้อน", description: "ไม้ยืนต้นผลัดใบที่มีช่อดอกสีเหลืองยาวสวยงาม ออกดอกช่วงฤดูร้อน และเป็นสัญลักษณ์ของจังหวัดต่าง ๆ ในไทย" },
  { id: 27, name: "ลำไย", sci: "Dimocarpus longan", category: "plant", image: "images/plant-longan.svg", habitat: "ทุ่งโล่ง", description: "ไม้ผลเมืองร้อนที่ให้ผลเป็นพวงรสหวาน เปลือกสีน้ำตาลอมเหลือง เนื้อใสมีเมล็ดสีดำอยู่ตรงกลาง" },
  { id: 28, name: "ทุเรียน", sci: "Durio zibethinus", category: "plant", image: "images/plant-durian.svg", habitat: "ป่าดิบชื้น", description: "ไม้ผลเขตร้อนที่มีเปลือกเป็นหนามแหลมและมีกลิ่นเฉพาะตัว เนื้อในสีเหลืองนุ่มหวาน เป็นผลไม้เศรษฐกิจสำคัญ" },
  { id: 29, name: "มะพร้าว", sci: "Cocos nucifera", category: "plant", image: "images/plant-coconut.svg", habitat: "ป่าชายเลน", description: "ไม้ยืนต้นตระกูลปาล์มที่ขึ้นได้ดีในพื้นที่ชายฝั่งและเขตร้อน มีผลขนาดใหญ่ที่ใช้เป็นอาหารและเครื่องดื่มได้" },
  { id: 30, name: "กล้วย", sci: "Musa", category: "plant", image: "images/plant-banana.svg", habitat: "ป่าดิบชื้น", description: "พืชล้มลุกขนาดใหญ่ที่มีใบยาวรูปพาย ออกเครือผลเป็นหวี ปลูกง่ายและเป็นอาหารหลักในหลายประเทศ" },
  { id: 31, name: "ข้าว", sci: "Oryza sativa", category: "plant", image: "images/plant-rice.svg", habitat: "พื้นที่ชุ่มน้ำ", description: "พืชล้มลุกในวงศ์หญ้าที่ปลูกในนาข้าว เป็นธัญพืชสำคัญที่เลี้ยงประชากรมากกว่าครึ่งโลก" },
  { id: 32, name: "ต้นสน", sci: "Pinaceae", category: "plant", image: "images/plant-pine.svg", habitat: "ภูเขาสูง", description: "ไม้ยืนต้นตระกูลสนที่มีใบเป็นเข็มและผลเป็นลูกสน ชอบอากาศเย็นและขึ้นได้ดีบนพื้นที่สูง" },
  { id: 33, name: "ต้นโอ๊ก", sci: "Quercus", category: "plant", image: "images/plant-oak.svg", habitat: "ป่าเขตร้อน", description: "ไม้ยืนต้นขนาดใหญ่ที่มีใบหยักและผลเป็นลูกโอ๊ก เนื้อไม้แข็งแรงและเป็นแหล่งอาหารของสัตว์ป่าหลายชนิด" },
  { id: 34, name: "ต้นเมเปิล", sci: "Acer", category: "plant", image: "images/plant-maple.svg", habitat: "ภูเขาสูง", description: "ไม้ยืนต้นที่ใบเปลี่ยนสีเป็นสีแดงหรือเหลืองในฤดูใบไม้ร่วง น้ำเลี้ยงในลำต้นบางชนิดใช้ทำน้ำเชื่อมเมเปิล" },
  { id: 35, name: "ซากุระ", sci: "Prunus serrulata", category: "plant", image: "images/plant-cherry.svg", habitat: "ภูเขาสูง", description: "ไม้ดอกที่มีดอกสีชมพูบานสะพรั่งช่วงต้นฤดูใบไม้ผลิ เป็นสัญลักษณ์ของฤดูกาลในญี่ปุ่นและเอเชียตะวันออก" },
  { id: 36, name: "บัวกระด้ง", sci: "Victoria amazonica", category: "plant", image: "images/plant-victoria.svg", habitat: "แหล่งน้ำจืด", description: "บัวยักษ์ที่มีใบกลมขนาดใหญ่ลอยน้ำในลุ่มน้ำแอมะซอน ดอกมีสีขาวเปลี่ยนเป็นชมพูและมีกลิ่นหอมแรง" },
  { id: 37, name: "หญ้าแฝก", sci: "Chrysopogon zizanioides", category: "plant", image: "images/plant-vetiver.svg", habitat: "ทุ่งโล่ง", description: "พืชตระกูลหญ้าที่มีรากลึก ช่วยป้องกันการกัดเซาะหน้าดินและน้ำไหลบ่า นิยมปลูกเพื่ออนุรักษ์ดินและสกัดน้ำมันหอมระเหย" },
  { id: 38, name: "ว่านหางจระเข้", sci: "Aloe vera", category: "plant", image: "images/plant-aloe.svg", habitat: "ทะเลทราย", description: "พืชอวบน้ำที่มีใบหนาและมีวุ้นอยู่ภายใน ใช้บรรเทาแผลไหม้และดูแลผิวพรรณ เป็นพืชทนแล้งที่ปลูกง่าย" },
  { id: 39, name: "ซากัวโร", sci: "Carnegiea gigantea", category: "plant", image: "images/plant-saguaro.svg", habitat: "ทะเลทราย", description: "แคคตัสขนาดใหญ่ที่มีลำต้นสูงและมีแขนง ผลของแคคตัสเป็นอาหารของชาวพื้นเมืองและสัตว์ในทะเลทราย" },
  { id: 40, name: "มะขาม", sci: "Tamarindus indica", category: "plant", image: "images/plant-tamarind.svg", habitat: "ทุ่งโล่ง", description: "ไม้ยืนต้นเขตร้อนที่มีฝักยาวรสเปรี้ยว ใช้ปรุงอาหารและทำเครื่องดื่ม ให้ร่มเงาได้ดี" },
  { id: 41, name: "ต้นไทร", sci: "Ficus", category: "plant", image: "images/plant-banyan.svg", habitat: "ป่าดิบชื้น", description: "ไม้ยืนต้นขนาดใหญ่ที่มีรากอากาศห้อยลงมา ผลเป็นอาหารของนกและค้างคาว ช่วยรักษาความชุ่มชื้นในป่า" },
  { id: 42, name: "ไอวี่", sci: "Hedera helix", category: "plant", image: "images/plant-ivy.svg", habitat: "ป่าดิบชื้น", description: "ไม้เลื้อยที่เกาะเกี่ยวต้นไม้และผนังด้วยรากพิเศษ ใบมีรูปร่างสวยงามและช่วยคลุมดินไม่ให้แห้ง" },
  { id: 43, name: "ลิ้นมังกร", sci: "Dracaena trifasciata", category: "plant", image: "images/plant-snakeplant.svg", habitat: "ทะเลทราย", description: "ไม้ประดับที่มีใบยาวแคบสีเขียวลายขาว ปลูกง่ายและทนแล้ง สามารถช่วยฟอกอากาศภายในบ้านได้ดี" },
  { id: 44, name: "เดซี่", sci: "Bellis perennis", category: "plant", image: "images/plant-daisy.svg", habitat: "ทุ่งโล่ง", description: "ไม้ดอกขนาดเล็กที่มีกลีบสีขาวรอบดวงดอกสีเหลือง มักขึ้นเป็นทุ่งในเขตอากาศหนาวและอบอุ่น" },
  { id: 45, name: "คาร์เนชัน", sci: "Dianthus caryophyllus", category: "plant", image: "images/plant-carnation.svg", habitat: "ทุ่งโล่ง", description: "ไม้ดอกที่มีกลีบซ้อนกันเป็นชั้นและมีกลิ่นหอมอ่อน ๆ นิยมใช้ในงานเฉลิมฉลองและงานประดับ" },
  { id: 46, name: "ลิลลี่", sci: "Lilium", category: "plant", image: "images/plant-lily.svg", habitat: "ภูเขาสูง", description: "ไม้ดอกหัวใต้ดินที่มีดอกทรงแตรขนาดใหญ่และมีกลิ่นหอม เป็นที่นิยมในการจัดช่อดอกไม้ทั่วโลก" },
  { id: 47, name: "มะเขือเทศ", sci: "Solanum lycopersicum", category: "plant", image: "images/plant-tomato.svg", habitat: "ทุ่งโล่ง", description: "พืชล้มลุกที่ให้ผลกลมสีแดงหรือเหลือง รสเปรี้ยวหวาน ใช้ประกอบอาหารและเป็นแหล่งวิตามินสำคัญ" },
  { id: 48, name: "พริก", sci: "Capsicum annuum", category: "plant", image: "images/plant-chili.svg", habitat: "ทุ่งโล่ง", description: "พืชล้มลุกที่มีผลรูปทรงหลากหลายและมีรสเผ็ดจากสารแคปไซซิน นิยมใช้ปรุงอาหารทั่วโลก" },
  { id: 49, name: "สิงโต", sci: "Panthera leo", category: "animal", image: "images/animal-lion.svg", habitat: "ทุ่งหญ้าสะวันนา", description: "เสือขนาดใหญ่ที่ตัวผู้มีแผงคอหนา อาศัยอยู่เป็นฝูงในทุ่งหญ้าสะวันนา และเป็นสัญลักษณ์ของพลังและความกล้าหาญ" },
  { id: 50, name: "เสือดาว", sci: "Panthera pardus", category: "animal", image: "images/animal-leopard.svg", habitat: "ป่าเขตร้อน", description: "เสือขนาดกลางที่มีลายจุดสีดำบนลำตัวสีเหลืองทอง ปีนต้นไม้และว่ายน้ำเก่ง ปรับตัวได้หลายแหล่งที่อยู่" },
  { id: 51, name: "หมีขั้วโลก", sci: "Ursus maritimus", category: "animal", image: "images/animal-polarbear.svg", habitat: "ขั้วโลก", description: "หมีขนาดใหญ่ที่อาศัยในพื้นที่น้ำแข็งขั้วโลกเหนือ มีขนหนาสีขาวและไขมันหนาเพื่อป้องกันความหนาวเย็น" },
  { id: 52, name: "หมีควาย", sci: "Ursus thibetanus", category: "animal", image: "images/animal-blackbear.svg", habitat: "ป่าเขตร้อน", description: "หมีสีดำที่มีขนรอบคอยาวและมีรูปพระจันทร์สีขาวบนอก กินพืชและแมลงเป็นอาหาร พบได้ในป่าเอเชีย" },
  { id: 53, name: "ช้างแอฟริกา", sci: "Loxodonta africana", category: "animal", image: "images/animal-africanelephant.svg", habitat: "ทุ่งหญ้าสะวันนา", description: "สัตว์บกขนาดใหญ่ที่สุดในโลก มีหูใหญ่และงวงยาว อาศัยอยู่เป็นฝูงในทุ่งหญ้าสะวันนาของทวีปแอฟริกา" },
  { id: 54, name: "แรด", sci: "Rhinocerotidae", category: "animal", image: "images/animal-rhino.svg", habitat: "ทุ่งหญ้าสะวันนา", description: "สัตว์เลี้ยงลูกด้วยนมขนาดใหญ่ที่มีผิวหนังหนาและมีเขาที่จมูก อยู่ในสถานะใกล้สูญพันธุ์และต้องการการอนุรักษ์อย่างเร่งด่วน" },
  { id: 55, name: "ยีราฟ", sci: "Giraffa camelopardalis", category: "animal", image: "images/animal-giraffe.svg", habitat: "ทุ่งหญ้าสะวันนา", description: "สัตว์เลี้ยงลูกด้วยนมที่สูงที่สุดในโลก มีคอยาวและลิ้นยาวสำหรับกินใบไม้บนยอดไม้สูง" },
  { id: 56, name: "ม้าลาย", sci: "Equus quagga", category: "animal", image: "images/animal-zebra.svg", habitat: "ทุ่งหญ้าสะวันนา", description: "สัตว์กีบที่มีลายทางขาวดำเฉพาะตัว อาศัยอยู่เป็นฝูงในแอฟริกา ลายทางช่วยพรางตัวจากผู้ล่า" },
  { id: 57, name: "อูฐ", sci: "Camelus", category: "animal", image: "images/animal-camel.svg", habitat: "ทะเลทราย", description: "สัตว์เลี้ยงลูกด้วยนมที่กักเก็บไขมันไว้ในโหนกหลัง สามารถเดินทางไกลในทะเลทรายได้โดยไม่ต้องดื่มน้ำบ่อย" },
  { id: 58, name: "โลมา", sci: "Delphinidae", category: "animal", image: "images/animal-dolphin.svg", habitat: "มหาสมุทร", description: "สัตว์เลี้ยงลูกด้วยนมในทะเลที่มีสติปัญญาสูง อยู่รวมกันเป็นฝูงและสื่อสารด้วยเสียงคลิก" },
  { id: 59, name: "ปลาฉลาม", sci: "Selachimorpha", category: "animal", image: "images/animal-shark.svg", habitat: "มหาสมุทร", description: "ปลาที่มีโครงกระดูกอ่อนและฟันแหลมหลายแถว เป็นผู้ล่าสำคัญในระบบนิเวศทางทะเล" },
  { id: 60, name: "ปลาหมึก", sci: "Cephalopoda", category: "animal", image: "images/animal-squid.svg", habitat: "มหาสมุทร", description: "สัตว์ทะเลที่มีแขนและหนวดหลายเส้น เปลี่ยนสีผิวและพ่นหมึกเพื่อหลบหนีศัตรูได้อย่างรวดเร็ว" },
  { id: 61, name: "ปู", sci: "Brachyura", category: "animal", image: "images/animal-crab.svg", habitat: "แนวปะการัง", description: "สัตว์น้ำที่มีเปลือกแข็งหุ้มลำตัวและมีก้ามสำหรับป้องกันตัว อาศัยอยู่ทั้งในทะเลและแหล่งน้ำจืด" },
  { id: 62, name: "กุ้ง", sci: "Decapoda", category: "animal", image: "images/animal-shrimp.svg", habitat: "แนวปะการัง", description: "สัตว์น้ำที่มีเปลือกแข็งและมีขาหลายคู่ อาศัยในทะเลและน้ำจืด เป็นอาหารสำคัญทางเศรษฐกิจ" },
  { id: 63, name: "ผึ้ง", sci: "Apis", category: "animal", image: "images/animal-bee.svg", habitat: "ทุ่งโล่ง", description: "แมลงสังคมที่อาศัยอยู่เป็นรัง ช่วยผสมเกสรพืชและผลิตน้ำผึ้งที่เป็นประโยชน์ต่อมนุษย์" },
  { id: 64, name: "มด", sci: "Formicidae", category: "animal", image: "images/animal-ant.svg", habitat: "ป่าดิบชื้น", description: "แมลงสังคมขนาดเล็กที่ทำงานร่วมกันเป็นรัง มีบทบาทสำคัญในการย่อยสลายซากและช่วยกระจายเมล็ดพันธุ์" },
  { id: 65, name: "ตั๊กแตน", sci: "Orthoptera", category: "animal", image: "images/animal-grasshopper.svg", habitat: "ทุ่งหญ้าสะวันนา", description: "แมลงที่กระโดดเก่งและกินพืชเป็นอาหาร บางชนิดอพยพเป็นฝูงใหญ่และสร้างความเสียหายแก่พืชผล" },
  { id: 66, name: "เต่าบก", sci: "Testudinidae", category: "animal", image: "images/animal-tortoise.svg", habitat: "ทุ่งหญ้าสะวันนา", description: "สัตว์เลื้อยคลานที่มีกระดองแข็งและเดินช้า กินพืชเป็นอาหารและมีอายุยืนยาวได้หลายสิบปี" },
  { id: 67, name: "งู", sci: "Serpentes", category: "animal", image: "images/animal-snake.svg", habitat: "ป่าดิบชื้น", description: "สัตว์เลื้อยคลานที่ไม่มีขาและมีลิ้นแยกสองแฉกสำหรับรับกลิ่น บางชนิดมีพิษใช้ป้องกันตัวและล่าเหยื่อ" },
  { id: 68, name: "จิ้งจก", sci: "Gekkota", category: "animal", image: "images/animal-gecko.svg", habitat: "ป่าดิบชื้น", description: "สัตว์เลื้อยคลานขนาดเล็กที่ปีนผนังได้เก่ง ช่วยควบคุมจำนวนแมลงและส่งเสียงร้องเฉพาะตัวในเวลากลางคืน" },
  { id: 69, name: "กบ", sci: "Anura", category: "animal", image: "images/animal-frog.svg", habitat: "พื้นที่ชุ่มน้ำ", description: "สัตว์สะเทินน้ำสะเทินบกที่ پوستเปียกชื้น ผสมพันธุ์ในน้ำและส่งเสียงร้อง ตัวอ่อนเรียกว่าลูกอ๊อด" },
  { id: 70, name: "นกอินทรี", sci: "Aquila", category: "animal", image: "images/animal-eagle.svg", habitat: "ภูเขาสูง", description: "นกนักล่าขนาดใหญ่ที่มีสายตาเฉียบคมและกรงเล็บแข็งแรง เป็นสัญลักษณ์ของความแข็งแกร่ง" },
  { id: 71, name: "นกยูง", sci: "Pavo cristatus", category: "animal", image: "images/animal-peacock.svg", habitat: "ป่าเขตร้อน", description: "นกขนาดใหญ่ที่ตัวผู้มีขนหางยาวสีสันสดใสสำหรับดึงดูดตัวเมีย ร้องเสียงดังและอาศัยในป่าโปร่ง" },
  { id: 72, name: "นกฟลามิงโก", sci: "Phoenicopteridae", category: "animal", image: "images/animal-flamingo.svg", habitat: "พื้นที่ชุ่มน้ำ", description: "นกสีชมพูขาสูงที่อาศัยอยู่เป็นฝูงในทะเลสาบตื้น อาหารหลักคือสาหร่ายและสัตว์น้ำขนาดเล็กที่มีสารสีธรรมชาติ" },
];

const occurrenceSeed = [
  { id: 1, speciesId: 1, place: "บึงบอระเพ็ด นครสวรรค์", lat: 15.7, lng: 100.2, date: "2026-07-12" },
  { id: 2, speciesId: 1, place: "ทะเลสาบสุพรรณบุรี", lat: 14.47, lng: 100.0, date: "2026-08-03" },
  { id: 3, speciesId: 1, place: "ทะเลสาบโลทก อินเดีย", lat: 24.3, lng: 93.8, date: "2026-08-18" },
  { id: 4, speciesId: 2, place: "ทุ่งทานตะวัน ลพบุรี", lat: 14.8, lng: 100.65, date: "2026-09-05" },
  { id: 5, speciesId: 2, place: "แคว้นพรอวองซ์ ฝรั่งเศส", lat: 43.9, lng: 5.0, date: "2026-09-21" },
  { id: 6, speciesId: 3, place: "ทะเลทรายโซนอรัน เม็กซิโก", lat: 29.0, lng: -112.0, date: "2026-10-02" },
  { id: 7, speciesId: 3, place: "ทะเลทรายอาตากามา ชิลี", lat: -23.5, lng: -69.0, date: "2026-10-14" },
  { id: 8, speciesId: 4, place: "เขาใหญ่ ปราจีนบุรี", lat: 14.44, lng: 101.37, date: "2026-07-25" },
  { id: 9, speciesId: 4, place: "อุทยานแห่งชาติยาลา ศรีลังกา", lat: 6.4, lng: 81.5, date: "2026-08-29" },
  { id: 10, speciesId: 4, place: "เกาะสุมาตรา อินโดนีเซีย", lat: -0.6, lng: 101.5, date: "2026-11-06" },
  { id: 11, speciesId: 5, place: "อุทยานแห่งชาติเขาสก สุราษฎร์ธานี", lat: 8.9, lng: 98.5, date: "2026-09-11" },
  { id: 12, speciesId: 5, place: "ป่าบอร์เนียว มาเลเซีย", lat: 3.5, lng: 114.5, date: "2026-10-27" },
  { id: 13, speciesId: 6, place: "เกาะเต่า สุราษฎร์ธานี", lat: 10.1, lng: 99.83, date: "2026-11-15" },
  { id: 14, speciesId: 6, place: "เกรตแบร์ริเออร์รีฟ ออสเตรเลีย", lat: -18.3, lng: 147.7, date: "2026-12-04" },
  { id: 15, speciesId: 6, place: "ทะเลอันดามัน ภูเก็ต", lat: 7.9, lng: 98.4, date: "2026-12-18" },
  { id: 16, speciesId: 7, place: "อุทยานแห่งชาติเขาใหญ่", lat: 14.44, lng: 101.37, date: "2026-07-09" },
  { id: 17, speciesId: 8, place: "สวนคอยเคนฮอฟ เนเธอร์แลนด์", lat: 52.27, lng: 4.55, date: "2026-08-12" },
  { id: 18, speciesId: 9, place: "ดอยอ่างขาง เชียงใหม่", lat: 19.9, lng: 99.05, date: "2026-09-02" },
  { id: 19, speciesId: 10, place: "แม่สอด ตาก", lat: 16.75, lng: 98.57, date: "2026-07-20" },
  { id: 20, speciesId: 11, place: "ป่าไผ่เกียวโต ญี่ปุ่น", lat: 35.01, lng: 135.77, date: "2026-08-08" },
  { id: 21, speciesId: 12, place: "อุทยานแห่งชาติเขาใหญ่", lat: 14.44, lng: 101.37, date: "2026-09-17" },
  { id: 22, speciesId: 13, place: "สวนมะม่วง ฉะเชิงเทรา", lat: 13.69, lng: 101.07, date: "2026-10-05" },
  { id: 23, speciesId: 14, place: "ป่าคอนวอลล์ อังกฤษ", lat: 50.2, lng: -4.9, date: "2026-11-02" },
  { id: 24, speciesId: 15, place: "ป่าชายเลนระนอง", lat: 9.97, lng: 98.63, date: "2026-12-01" },
  { id: 25, speciesId: 16, place: "เขตรักษาพันธุ์สัตว์ป่าทุ่งใหญ่นเรศวร", lat: 14.9, lng: 99.1, date: "2026-07-15" },
  { id: 26, speciesId: 17, place: "มณฑลเสฉวน จีน", lat: 30.7, lng: 104.0, date: "2026-08-22" },
  { id: 27, speciesId: 18, place: "ทวีปแอนตาร์กติกา", lat: -65.0, lng: 60.0, date: "2026-09-25" },
  { id: 28, speciesId: 19, place: "หมู่เกาะสิมิลัน พังงา", lat: 8.6, lng: 97.65, date: "2026-10-10" },
  { id: 29, speciesId: 20, place: "อุทยานแห่งชาติปางสีดา สระแก้ว", lat: 13.5, lng: 102.1, date: "2026-11-08" },
  { id: 30, speciesId: 21, place: "อ่าวไทย ประจวบคีรีขันธ์", lat: 11.8, lng: 99.8, date: "2026-12-12" },
  { id: 31, speciesId: 22, place: "เขตรักษาพันธุ์สัตว์ป่าทุ่งใหญ่นเรศวร", lat: 14.9, lng: 99.1, date: "2026-07-28" },
  { id: 32, speciesId: 23, place: "อุทยานแห่งชาติแก่งกระจาน", lat: 12.9, lng: 99.6, date: "2026-10-21" },
  { id: 33, speciesId: 24, place: "บึงบอระเพ็ด นครสวรรค์", lat: 15.7, lng: 100.2, date: "2026-11-26" },
  { id: 34, speciesId: 25, place: "กรุงเทพมหานคร", lat: 13.85, lng: 100.6, date: "2026-07-05" },
  { id: 35, speciesId: 26, place: "อุทยานแห่งชาติเขาใหญ่", lat: 14.44, lng: 101.37, date: "2026-07-18" },
  { id: 36, speciesId: 27, place: "ลำพูน", lat: 18.58, lng: 99.01, date: "2026-08-06" },
  { id: 37, speciesId: 28, place: "จันทบุรี", lat: 12.61, lng: 102.1, date: "2026-08-19" },
  { id: 38, speciesId: 29, place: "สุราษฎร์ธานี", lat: 9.14, lng: 99.33, date: "2026-09-04" },
  { id: 39, speciesId: 30, place: "กาญจนบุรี", lat: 14.02, lng: 99.53, date: "2026-09-14" },
  { id: 40, speciesId: 31, place: "สุพรรณบุรี", lat: 14.47, lng: 100.12, date: "2026-10-01" },
  { id: 41, speciesId: 32, place: "ดอยอินทนนท์ เชียงใหม่", lat: 18.59, lng: 98.49, date: "2026-10-12" },
  { id: 42, speciesId: 33, place: "ป่าบาวาเรีย เยอรมนี", lat: 48.1, lng: 11.6, date: "2026-10-24" },
  { id: 43, speciesId: 34, place: "เกียวโต ญี่ปุ่น", lat: 35.01, lng: 135.77, date: "2026-11-05" },
  { id: 44, speciesId: 35, place: "โตเกียว ญี่ปุ่น", lat: 35.68, lng: 139.69, date: "2026-11-16" },
  { id: 45, speciesId: 36, place: "แม่น้ำแอมะซอน บราซิล", lat: -3.1, lng: -60.0, date: "2026-11-27" },
  { id: 46, speciesId: 37, place: "ดอยสะเก็ด เชียงใหม่", lat: 18.9, lng: 99.2, date: "2026-12-03" },
  { id: 47, speciesId: 38, place: "ทะเลทรายโมฮาวี สหรัฐอเมริกา", lat: 35.0, lng: -115.5, date: "2026-12-09" },
  { id: 48, speciesId: 39, place: "ทะเลทรายโซนอรัน เม็กซิโก", lat: 29.0, lng: -112.0, date: "2026-07-22" },
  { id: 49, speciesId: 40, place: "ราชบุรี", lat: 13.53, lng: 99.81, date: "2026-08-14" },
  { id: 50, speciesId: 41, place: "นครราชสีมา", lat: 14.97, lng: 102.1, date: "2026-08-27" },
  { id: 51, speciesId: 42, place: "ป่าดำ เยอรมนี", lat: 48.5, lng: 9.2, date: "2026-09-20" },
  { id: 52, speciesId: 43, place: "ลพบุรี", lat: 14.8, lng: 100.65, date: "2026-10-07" },
  { id: 53, speciesId: 44, place: "ทุ่งหญ้าเดนมาร์ก", lat: 55.7, lng: 12.5, date: "2026-10-18" },
  { id: 54, speciesId: 45, place: "เนเธอร์แลนด์", lat: 52.1, lng: 5.2, date: "2026-11-01" },
  { id: 55, speciesId: 46, place: "ญี่ปุ่น", lat: 36.2, lng: 138.2, date: "2026-11-13" },
  { id: 56, speciesId: 47, place: "เชียงใหม่", lat: 18.79, lng: 98.98, date: "2026-12-06" },
  { id: 57, speciesId: 48, place: "อุบลราชธานี", lat: 15.25, lng: 105.0, date: "2026-12-16" },
  { id: 58, speciesId: 49, place: "อุทยานเซเรนเกติ แทนซาเนีย", lat: -2.3, lng: 34.8, date: "2026-07-04" },
  { id: 59, speciesId: 50, place: "ป่าดิบชื้นมาเลเซีย", lat: 4.2, lng: 102.2, date: "2026-07-16" },
  { id: 60, speciesId: 51, place: "ขั้วโลกเหนือ", lat: 78.2, lng: 15.6, date: "2026-08-01" },
  { id: 61, speciesId: 52, place: "อุทยานแห่งชาติแก่งกระจาน", lat: 12.9, lng: 99.6, date: "2026-08-15" },
  { id: 62, speciesId: 53, place: "อุทยานเซเรนเกติ แทนซาเนีย", lat: -2.3, lng: 34.8, date: "2026-08-30" },
  { id: 63, speciesId: 54, place: "อุทยานคาซิรังกา อินเดีย", lat: 26.6, lng: 93.3, date: "2026-09-09" },
  { id: 64, speciesId: 55, place: "ทุ่งหญ้าสะวันนา เคนยา", lat: -1.5, lng: 37.0, date: "2026-09-19" },
  { id: 65, speciesId: 56, place: "เอโตชา นามิเบีย", lat: -18.8, lng: 16.0, date: "2026-09-30" },
  { id: 66, speciesId: 57, place: "ทะเลทรายกาลาฮารี บอตสวานา", lat: -23.0, lng: 24.0, date: "2026-10-09" },
  { id: 67, speciesId: 58, place: "อ่าวไทย ชลบุรี", lat: 13.3, lng: 100.9, date: "2026-10-20" },
  { id: 68, speciesId: 59, place: "เกาะสมุย สุราษฎร์ธานี", lat: 9.6, lng: 99.9, date: "2026-11-03" },
  { id: 69, speciesId: 60, place: "ทะเลอันดามัน กระบี่", lat: 7.8, lng: 98.8, date: "2026-11-12" },
  { id: 70, speciesId: 61, place: "ป่าชายเลนจันทบุรี", lat: 12.5, lng: 101.9, date: "2026-11-22" },
  { id: 71, speciesId: 62, place: "พระนครศรีอยุธยา", lat: 14.35, lng: 100.57, date: "2026-12-02" },
  { id: 72, speciesId: 63, place: "สวนผลไม้ จันทบุรี", lat: 12.6, lng: 102.1, date: "2026-12-08" },
  { id: 73, speciesId: 64, place: "ป่าดิบชื้น เขาใหญ่", lat: 14.44, lng: 101.37, date: "2026-07-07" },
  { id: 74, speciesId: 65, place: "ทุ่งหญ้าสะวันนา เคนยา", lat: -1.0, lng: 36.5, date: "2026-07-24" },
  { id: 75, speciesId: 66, place: "หมู่เกาะกาลาปากอส เอกวาดอร์", lat: -0.7, lng: -90.3, date: "2026-08-05" },
  { id: 76, speciesId: 67, place: "ป่าดิบชื้น สุราษฎร์ธานี", lat: 9.1, lng: 99.3, date: "2026-08-20" },
  { id: 77, speciesId: 68, place: "กรุงเทพมหานคร", lat: 13.75, lng: 100.5, date: "2026-09-08" },
  { id: 78, speciesId: 69, place: "ป่าพรุสิรินธร นราธิวาส", lat: 6.4, lng: 101.8, date: "2026-09-23" },
  { id: 79, speciesId: 70, place: "ภูเขาสูง เนปาล", lat: 28.0, lng: 86.8, date: "2026-10-14" },
  { id: 80, speciesId: 71, place: "อุทยานแห่งชาติปางสีดา สระแก้ว", lat: 13.5, lng: 102.1, date: "2026-10-28" },
  { id: 81, speciesId: 72, place: "ทะเลสาบนากูรู เคนยา", lat: -0.4, lng: 36.1, date: "2026-11-19" },
];

// ฐานข้อมูล D1: สร้างตารางและใส่ข้อมูลตั้งต้นครั้งแรกก่อนใช้งาน
let dbReady = null;

function ensureDb() {
  if (!dbReady) {
    dbReady = initDb().catch((error) => {
      dbReady = null;
      throw error;
    });
  }
  return dbReady;
}

async function initDb() {
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL
    )
  `).run();

  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )
  `).run();

  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS species (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      sci TEXT NOT NULL,
      category TEXT NOT NULL,
      habitat TEXT NOT NULL,
      description TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT ''
    )
  `).run();

  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS occurrences (
      id INTEGER PRIMARY KEY,
      species_id INTEGER NOT NULL,
      place TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      found_on TEXT NOT NULL
    )
  `).run();

  const speciesCount = await env.DB.prepare("SELECT COUNT(*) AS total FROM species").first();
  if (!speciesCount || speciesCount.total < speciesSeed.length) {
    const inserts = speciesSeed.map((item) =>
      env.DB.prepare(
        "INSERT OR IGNORE INTO species (id, name, sci, category, habitat, description, image_url) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).bind(item.id, item.name, item.sci, item.category, item.habitat, item.description, item.image)
    );
    await env.DB.batch(inserts);
  }

  const occurrenceCount = await env.DB.prepare("SELECT COUNT(*) AS total FROM occurrences").first();
  if (!occurrenceCount || occurrenceCount.total < occurrenceSeed.length) {
    const inserts = occurrenceSeed.map((spot) =>
      env.DB.prepare(
        "INSERT OR IGNORE INTO occurrences (id, species_id, place, lat, lng, found_on) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(spot.id, spot.speciesId, spot.place, spot.lat, spot.lng, spot.date)
    );
    await env.DB.batch(inserts);
  }

  const imageUpdates = speciesSeed
    .filter((item) => legacyImages[item.id] && legacyImages[item.id] !== item.image)
    .map((item) =>
      env.DB.prepare("UPDATE species SET image_url = ? WHERE id = ? AND image_url = ?")
        .bind(item.image, item.id, legacyImages[item.id])
    );
  if (imageUpdates.length) await env.DB.batch(imageUpdates);
}

const legacyImages = {
  25: "images/plant-orchid.svg", 26: "images/plant-mango.svg", 27: "images/plant-mango.svg",
  28: "images/plant-mango.svg", 29: "images/plant-mangrove.svg", 30: "images/plant-bamboo.svg",
  31: "images/plant-bamboo.svg", 32: "images/plant-teak.svg", 33: "images/plant-teak.svg",
  34: "images/plant-mango.svg", 35: "images/plant-rose.svg", 36: "images/plant-lotus.svg",
  37: "images/plant-bamboo.svg", 38: "images/plant-cactus.svg", 39: "images/plant-cactus.svg",
  40: "images/plant-teak.svg", 41: "images/plant-teak.svg", 42: "images/plant-fern.svg",
  43: "images/plant-cactus.svg", 44: "images/plant-tulip.svg", 45: "images/plant-rose.svg",
  46: "images/plant-orchid.svg", 47: "images/plant-mango.svg", 48: "images/plant-tulip.svg",
  49: "images/animal-tiger.svg", 50: "images/animal-tiger.svg", 51: "images/animal-panda.svg",
  52: "images/animal-panda.svg", 53: "images/animal-elephant.svg", 54: "images/animal-elephant.svg",
  55: "images/animal-deer.svg", 56: "images/animal-deer.svg", 57: "images/animal-deer.svg",
  58: "images/animal-whale.svg", 59: "images/animal-clownfish.svg", 60: "images/animal-whale.svg",
  61: "images/animal-turtle.svg", 62: "images/animal-clownfish.svg", 63: "images/animal-butterfly.svg",
  64: "images/animal-butterfly.svg", 65: "images/animal-butterfly.svg", 66: "images/animal-turtle.svg",
  67: "images/animal-crocodile.svg", 68: "images/animal-crocodile.svg", 69: "images/animal-crocodile.svg",
  70: "images/animal-hornbill.svg", 71: "images/animal-hornbill.svg", 72: "images/animal-penguin.svg",
};

const SPECIES_COLUMNS = "id, name, sci, category, habitat, description, image_url AS image";

app.get("/api/species", async (req, res) => {
  await ensureDb();
  const q = String(req.query.q || "").trim().toLowerCase();

  if (!q) {
    const { results } = await env.DB.prepare(`SELECT ${SPECIES_COLUMNS} FROM species ORDER BY id`).all();
    return res.json(results);
  }

  const like = `%${q}%`;
  const { results } = await env.DB.prepare(
    `SELECT ${SPECIES_COLUMNS} FROM species
     WHERE lower(name) LIKE ? OR lower(sci) LIKE ? OR lower(category) LIKE ? OR lower(habitat) LIKE ?
     ORDER BY id`
  ).bind(like, like, like, like).all();
  res.json(results);
});

app.get("/api/occurrences", async (req, res) => {
  await ensureDb();
  const { results } = await env.DB.prepare(`
    SELECT o.id, o.species_id AS speciesId, o.place, o.lat, o.lng, o.found_on AS date,
           s.name AS speciesName, s.sci AS speciesSci, s.category AS speciesCategory, s.image_url AS speciesImage
    FROM occurrences o
    LEFT JOIN species s ON s.id = o.species_id
    ORDER BY o.id
  `).all();

  res.json(results.map((row) => ({
    id: row.id,
    speciesId: row.speciesId,
    place: row.place,
    lat: row.lat,
    lng: row.lng,
    date: row.date,
    species: row.speciesName
      ? { name: row.speciesName, sci: row.speciesSci, category: row.speciesCategory, image: row.speciesImage }
      : null,
  })));
});

app.get("/api/stats", async (req, res) => {
  await ensureDb();
  const { results: speciesRows } = await env.DB.prepare("SELECT id, name, sci, category, habitat FROM species").all();
  const { results: occurrenceRows } = await env.DB.prepare("SELECT id, species_id AS speciesId, found_on AS date FROM occurrences").all();

  const plants = speciesRows.filter((item) => item.category === "plant");
  const animals = speciesRows.filter((item) => item.category === "animal");

  const monthNames = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const monthly = monthNames.map((label, index) => {
    const month = String(index + 1).padStart(2, "0");
    return { label, value: occurrenceRows.filter((spot) => spot.date.slice(5, 7) === month).length };
  });

  const topSpecies = speciesRows
    .map((item) => ({
      name: item.name,
      sci: item.sci,
      category: item.category,
      count: occurrenceRows.filter((spot) => spot.speciesId === item.id).length,
    }))
    .sort((a, b) => b.count - a.count);

  const habitats = [...new Set(speciesRows.map((item) => item.habitat))].map((habitat) => ({
    label: habitat,
    value: occurrenceRows.filter((spot) => speciesRows.find((item) => item.id === spot.speciesId && item.habitat === habitat)).length,
  }));

  res.json({
    totals: {
      species: speciesRows.length,
      plants: plants.length,
      animals: animals.length,
      sightings: occurrenceRows.length,
    },
    byCategory: [
      { label: "Plants", value: plants.length },
      { label: "Animals", value: animals.length },
    ],
    monthly,
    topSpecies,
    habitats,
  });
});

// จำแนกชนิดจากภาพถ่าย: โครงสร้างพร้อมสำหรับต่อโมเดล AI ภายนอก ตอนนี้ตอบผลลัพธ์ตัวอย่างก่อน
app.post("/api/identify", async (req, res) => {
  const { image = "", filename = "" } = req.body || {};
  if (!image && !filename) return res.status(400).json({ error: "กรุณาเลือกรูปภาพก่อน" });

  await ensureDb();
  const { results } = await env.DB.prepare(`SELECT ${SPECIES_COLUMNS} FROM species ORDER BY id`).all();
  if (!results.length) return res.status(404).json({ error: "ยังไม่มีข้อมูลสิ่งมีชีวิตในฐานข้อมูล" });

  const seed = String(filename || image).length;
  const matched = results[seed % results.length];
  res.json({
    demo: true,
    matched: {
      id: matched.id,
      name: matched.name,
      sci: matched.sci,
      category: matched.category,
      image: matched.image,
      habitat: matched.habitat,
      description: matched.description,
      confidence: 0.78 + (seed % 15) / 100,
    },
    message: "นี่คือผลลัพธ์ตัวอย่างจากข้อมูลจำลอง ยังไม่ได้รับการเชื่อมต่อกับโมเดลจำแนกภาพจริง",
  });
});

createServer(app).listen(8080);
export default httpServerHandler({ port: 8080 });
