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
