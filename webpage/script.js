// JavaScript: สิ่งที่เกิดขึ้นตอนกด

async function api(path, options = {}) {
  const res = await fetch(path, {
    method: options.method || "GET",
    headers: options.body ? { "Content-Type": "application/json" } : {},
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

function showError(box, message) {
  box.textContent = message;
  box.hidden = false;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ปุ่มตา: แสดงหรือซ่อนรหัสผ่าน
document.querySelectorAll(".toggle-password").forEach((button) => {
  button.addEventListener("click", () => {
    const input = button.closest(".password-wrap").querySelector("input");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.classList.toggle("showing", show);
  });
});

// หน้าเข้าสู่ระบบ
const loginForm = document.getElementById("login-form");
if (loginForm) {
  const identifier = document.getElementById("login-identifier");
  const password = document.getElementById("login-password");
  const error = document.getElementById("login-error");
  const submit = loginForm.querySelector(".btn-full");

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.hidden = true;
    if (!identifier.value.trim()) return showError(error, "กรอก Username หรือ Email ก่อนนะ");
    if (!password.value) return showError(error, "กรอกรหัสผ่านก่อนนะ");

    submit.disabled = true;
    const result = await api("/api/login", {
      method: "POST",
      body: { identifier: identifier.value.trim(), password: password.value },
    });

    if (result.ok) {
      window.location.replace("index.html");
    } else {
      submit.disabled = false;
      showError(error, result.data.error || "เข้าสู่ระบบไม่สำเร็จ");
    }
  });
}

// หน้าสมัครสมาชิก
const registerForm = document.getElementById("register-form");
if (registerForm) {
  const username = document.getElementById("register-username");
  const email = document.getElementById("register-email");
  const password = document.getElementById("register-password");
  const confirm = document.getElementById("register-confirm");
  const error = document.getElementById("register-error");
  const submit = registerForm.querySelector(".btn-full");

  registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.hidden = true;
    if (!username.value.trim()) return showError(error, "กรอก Username ก่อนนะ");
    if (!EMAIL_RE.test(email.value.trim())) return showError(error, "กรอก Email ให้ถูกต้อง เช่น name@mail.com");
    if (password.value.length < 6) return showError(error, "รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร");
    if (password.value !== confirm.value) return showError(error, "รหัสผ่านทั้งสองช่องไม่ตรงกัน");

    submit.disabled = true;
    const result = await api("/api/register", {
      method: "POST",
      body: { username: username.value.trim(), email: email.value.trim(), password: password.value },
    });

    if (result.ok) {
      const login = await api("/api/login", {
        method: "POST",
        body: { identifier: email.value.trim(), password: password.value },
      });
      window.location.replace(login.ok ? "index.html" : "login.html");
    } else {
      submit.disabled = false;
      showError(error, result.data.error || "สมัครสมาชิกไม่สำเร็จ");
    }
  });
}

// หน้าแรก: ต้องเข้าสู่ระบบก่อน และปุ่มออกจากระบบ
const logoutButton = document.getElementById("logout-btn");
if (logoutButton) {
  document.body.style.visibility = "hidden";

  (async () => {
    try {
      const me = await api("/api/me");
      if (!me.ok) {
        window.location.replace("login.html");
      } else {
        document.body.style.visibility = "visible";
      }
    } catch {
      document.body.style.visibility = "visible";
    }
  })();

  logoutButton.addEventListener("click", async () => {
    logoutButton.disabled = true;
    await api("/api/logout", { method: "POST" });
    window.location.replace("login.html");
  });
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

// หน้า Explore: รายการพืชและสัตว์ + ระบบค้นหา
const plantsGrid = document.getElementById("plants-grid");
if (plantsGrid) {
  const animalsGrid = document.getElementById("animals-grid");
  const searchInput = document.getElementById("species-search-input");
  const searchStatus = document.getElementById("search-status");
  let searchTimer;

  const speciesCard = (item) => `
    <article class="species-card">
      <img class="species-img" src="${escapeHtml(item.image)}" alt="ภาพประกอบ${escapeHtml(item.name)}">
      <div class="species-info">
        <h3>${escapeHtml(item.name)}</h3>
        <p class="sci-name">${escapeHtml(item.sci)}</p>
        <p>${escapeHtml(item.description)}</p>
      </div>
    </article>`;

  function renderSpecies(list) {
    const plants = list.filter((item) => item.category === "plant");
    const animals = list.filter((item) => item.category === "animal");
    plantsGrid.innerHTML = plants.length
      ? plants.map(speciesCard).join("")
      : '<p class="loading-text">ไม่พบข้อมูลพืชที่ค้นหา</p>';
    animalsGrid.innerHTML = animals.length
      ? animals.map(speciesCard).join("")
      : '<p class="loading-text">ไม่พบข้อมูลสัตว์ที่ค้นหา</p>';
  }

  async function loadSpecies(query = "") {
    try {
      const result = await api(`/api/species${query ? `?q=${encodeURIComponent(query)}` : ""}`);
      if (!result.ok) throw new Error();
      renderSpecies(result.data);
      searchStatus.textContent = query
        ? `พบ ${result.data.length} รายการสำหรับ "${query}"`
        : `แสดงสิ่งมีชีวิตทั้งหมด ${result.data.length} รายการ`;
    } catch {
      searchStatus.textContent = "โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง";
    }
  }

  loadSpecies();
  if (searchInput) {
    searchInput.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => loadSpecies(searchInput.value.trim()), 220);
    });
  }
}

// หน้า Explore: อัปโหลดภาพถ่ายเพื่อช่วยจำแนกชนิด
const identifyFile = document.getElementById("identify-file");
if (identifyFile) {
  const preview = document.getElementById("identify-preview");
  const previewImage = document.getElementById("identify-image");
  const identifyButton = document.getElementById("identify-btn");
  const resetButton = document.getElementById("identify-reset");
  const errorBox = document.getElementById("identify-error");
  const resultBox = document.getElementById("identify-result");
  let currentFile = null;
  let previewUrl = "";

  function resizeImage(file, maxSize) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      const url = URL.createObjectURL(file);
      image.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/jpeg", 0.65));
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("อ่านไฟล์ภาพไม่สำเร็จ"));
      };
      image.src = url;
    });
  }

  function showIdentifyResult(data) {
    const item = data.matched;
    resultBox.innerHTML = `
      <div class="identify-result-head">
        <img src="${escapeHtml(item.image)}" alt="ภาพประกอบ${escapeHtml(item.name)}">
        <div>
          <span class="demo-badge">ผลลัพธ์ตัวอย่าง</span>
          <h3>${escapeHtml(item.name)}</h3>
          <p class="sci-name">${escapeHtml(item.sci)}</p>
          <p class="confidence">ความมั่นใจ ${Math.round(item.confidence * 100)}% · ${item.category === "plant" ? "พืช" : "สัตว์"}</p>
        </div>
      </div>
      <p>${escapeHtml(item.description)}</p>
      <p class="identify-note">${escapeHtml(data.message)}</p>`;
    resultBox.hidden = false;
  }

  identifyFile.addEventListener("change", () => {
    const file = identifyFile.files[0];
    errorBox.hidden = true;
    resultBox.hidden = true;
    if (!file) return;
    if (!file.type.startsWith("image/")) return showError(errorBox, "กรุณาเลือกไฟล์รูปภาพ JPG หรือ PNG");
    if (file.size > 5 * 1024 * 1024) return showError(errorBox, "ไฟล์ภาพต้องมีขนาดไม่เกิน 5 MB");

    currentFile = file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    previewImage.src = previewUrl;
    preview.hidden = false;
  });

  resetButton.addEventListener("click", () => {
    identifyFile.value = "";
    currentFile = null;
    preview.hidden = true;
    resultBox.hidden = true;
    errorBox.hidden = true;
  });

  identifyButton.addEventListener("click", async () => {
    if (!currentFile) return;
    errorBox.hidden = true;
    resultBox.hidden = true;
    identifyButton.disabled = true;
    identifyButton.textContent = "กำลังจำแนก...";
    try {
      const image = await resizeImage(currentFile, 320);
      const result = await api("/api/identify", {
        method: "POST",
        body: { image, filename: currentFile.name },
      });
      if (!result.ok) throw new Error(result.data.error || "จำแนกภาพไม่สำเร็จ");
      showIdentifyResult(result.data);
    } catch (error) {
      showError(errorBox, error.message || "จำแนกภาพไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      identifyButton.disabled = false;
      identifyButton.textContent = "จำแนกชนิด";
    }
  });
}

// หน้า Global Map: แสดงตำแหน่งที่พบพืชและสัตว์
const mapCanvas = document.getElementById("map-canvas");
if (mapCanvas) {
  const markersBox = document.getElementById("map-markers");
  const listBox = document.getElementById("sighting-list");
  const detailBox = document.getElementById("sighting-detail");
  const countBox = document.getElementById("sighting-count");

  function showSpotDetail(spot) {
    const item = spot.species;
    detailBox.innerHTML = `
      <img class="sighting-detail-img" src="${escapeHtml(item.image)}" alt="ภาพประกอบ${escapeHtml(item.name)}">
      <span class="category-badge ${item.category}">${item.category === "plant" ? "Plants" : "Animals"}</span>
      <h3>${escapeHtml(item.name)}</h3>
      <p class="sci-name">${escapeHtml(item.sci)}</p>
      <p class="sighting-place">${escapeHtml(spot.place)}</p>
      <p class="sighting-meta">พบเมื่อ ${escapeHtml(spot.date)} · พิกัด ${spot.lat.toFixed(2)}, ${spot.lng.toFixed(2)}</p>`;
    detailBox.classList.add("has-spot");
  }

  (async () => {
    try {
      const result = await api("/api/occurrences");
      if (!result.ok) throw new Error();
      const spots = result.data;
      if (countBox) countBox.textContent = `พบทั้งหมด ${spots.length} ตำแหน่ง`;

      markersBox.innerHTML = "";
      listBox.innerHTML = "";

      spots.forEach((spot, index) => {
        const marker = document.createElement("button");
        marker.type = "button";
        marker.className = `map-marker ${spot.species.category}`;
        marker.style.left = `${((spot.lng + 180) / 360) * 100}%`;
        marker.style.top = `${((90 - spot.lat) / 180) * 100}%`;
        marker.setAttribute("aria-label", `${spot.species.name} ${spot.place}`);

        const item = document.createElement("button");
        item.type = "button";
        item.className = "sighting-item";
        item.innerHTML = `
          <img src="${escapeHtml(spot.species.image)}" alt="">
          <span>
            <strong>${escapeHtml(spot.species.name)}</strong>
            <small>${escapeHtml(spot.place)}</small>
          </span>`;

        const select = () => {
          markersBox.querySelectorAll(".map-marker").forEach((el) => el.classList.remove("active"));
          listBox.querySelectorAll(".sighting-item").forEach((el) => el.classList.remove("active"));
          marker.classList.add("active");
          item.classList.add("active");
          showSpotDetail(spot);
        };
        marker.addEventListener("click", select);
        item.addEventListener("click", select);

        markersBox.appendChild(marker);
        listBox.appendChild(item);
        if (index === 0) setTimeout(select, 0);
      });
    } catch {
      listBox.innerHTML = '<p class="loading-text">โหลดตำแหน่งไม่สำเร็จ กรุณาลองใหม่อีกครั้ง</p>';
    }
  })();
}

// หน้า Statistics: กราฟสถิติความหลากหลายทางชีวภาพ
const statsRoot = document.getElementById("stats-root");
if (statsRoot) {
  (async () => {
    try {
      const result = await api("/api/stats");
      if (!result.ok) throw new Error();
      const data = result.data;

      document.getElementById("stat-totals").innerHTML = `
        <div class="stat-card"><span>ชนิดสิ่งมีชีวิต</span><strong>${data.totals.species}</strong></div>
        <div class="stat-card"><span>Plants</span><strong>${data.totals.plants}</strong></div>
        <div class="stat-card"><span>Animals</span><strong>${data.totals.animals}</strong></div>
        <div class="stat-card"><span>การพบเห็น</span><strong>${data.totals.sightings}</strong></div>`;

      const maxMonthly = Math.max(1, ...data.monthly.map((item) => item.value));
      document.getElementById("monthly-chart").innerHTML = data.monthly.map((item) => `
        <div class="bar-col">
          <div class="bar-area">
            <span class="bar-value">${item.value}</span>
            <div class="bar-fill" style="height:${(item.value / maxMonthly) * 120}px"></div>
          </div>
          <span class="bar-label">${item.label}</span>
        </div>`).join("");

      const totalCategory = Math.max(1, data.totals.plants + data.totals.animals);
      const plantPercent = Math.round((data.totals.plants / totalCategory) * 100);
      const donut = document.getElementById("category-chart");
      donut.innerHTML = `
        <div class="donut" style="background: conic-gradient(var(--green-bright) 0 ${plantPercent}%, var(--green-dark) ${plantPercent}% 100%)">
          <span><strong>${totalCategory}</strong>ชนิด</span>
        </div>
        <ul class="donut-legend">
          <li><i style="background: var(--green-bright)"></i>Plants <strong>${data.totals.plants}</strong></li>
          <li><i style="background: var(--green-dark)"></i>Animals <strong>${data.totals.animals}</strong></li>
        </ul>`;

      const maxSpecies = Math.max(1, ...data.topSpecies.map((item) => item.count));
      document.getElementById("top-species").innerHTML = data.topSpecies.map((item) => `
        <div class="hbar-row">
          <div class="hbar-label"><span>${escapeHtml(item.name)}</span><em>${item.count} ครั้ง</em></div>
          <div class="hbar-track"><div class="hbar-fill" style="width:${(item.count / maxSpecies) * 100}%"></div></div>
        </div>`).join("");

      const maxHabitat = Math.max(1, ...data.habitats.map((item) => item.value));
      document.getElementById("habitat-list").innerHTML = data.habitats.map((item) => `
        <div class="hbar-row">
          <div class="hbar-label"><span>${escapeHtml(item.label)}</span><em>${item.value} ครั้ง</em></div>
          <div class="hbar-track"><div class="hbar-fill alt" style="width:${(item.value / maxHabitat) * 100}%"></div></div>
        </div>`).join("");
    } catch {
      statsRoot.innerHTML = '<p class="loading-text">โหลดสถิติไม่สำเร็จ กรุณาลองใหม่อีกครั้ง</p>';
    }
  })();
}

// หน้า Nature Knowledge: กรองหมวดหมู่บทความ
const knowledgeFilters = document.getElementById("knowledge-filters");
if (knowledgeFilters) {
  const buttons = knowledgeFilters.querySelectorAll("button");
  const cards = document.querySelectorAll(".knowledge-card");
  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      buttons.forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      const category = button.dataset.category;
      cards.forEach((card) => {
        card.hidden = category !== "all" && card.dataset.category !== category;
      });
    });
  });
}
