const authPanel = document.querySelector("#admin-auth");
const dashboard = document.querySelector("#dashboard");
const loginForm = document.querySelector("#admin-login-form");
const setupForm = document.querySelector("#admin-setup-form");
const appointmentRows = document.querySelector("#appointment-rows");
const filter = document.querySelector("#status-filter");
let appointments = [];

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request could not be completed.");
  return data;
}

function showMessage(element, message, success = false) {
  element.textContent = message;
  element.classList.toggle("success", success);
}

async function initialize() {
  const setup = await api("/api/setup");
  if (setup.required) {
    document.querySelector("#auth-title").textContent = "Create admin account";
    document.querySelector("#auth-intro").textContent = "Set up the clinic’s first administrator using the one-time key printed in the server terminal.";
    loginForm.hidden = true;
    setupForm.hidden = false;
  }
  const { user } = await api("/api/me");
  if (!user) {
    authPanel.hidden = false;
    return;
  }
  if (user.role !== "admin") {
    authPanel.hidden = false;
    showMessage(document.querySelector("#login-message"), "This page is for clinic admins. Sign in with an admin account.");
    return;
  }
  document.querySelector("#admin-name").textContent = `${user.name} · ${user.email}`;
  dashboard.hidden = false;
  await loadAppointments();
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = document.querySelector("#login-message");
  showMessage(message, "");
  const formData = new FormData(loginForm);
  try {
    await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ email: formData.get("email"), password: formData.get("password") })
    });
    location.reload();
  } catch (error) {
    showMessage(message, error.message);
  }
});

setupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = document.querySelector("#setup-message");
  showMessage(message, "");
  const formData = new FormData(setupForm);
  const payload = Object.fromEntries(formData.entries());
  try {
    await api("/api/setup/admin", { method: "POST", body: JSON.stringify(payload) });
    showMessage(message, "Admin account created. Opening dashboard…", true);
    location.reload();
  } catch (error) {
    showMessage(message, error.message);
  }
});

function appendCell(row, content, secondary = "") {
  const cell = document.createElement("td");
  const primary = document.createElement("strong");
  primary.textContent = content;
  cell.append(primary);
  if (secondary) {
    const sub = document.createElement("small");
    sub.textContent = secondary;
    cell.append(sub);
  }
  row.append(cell);
  return cell;
}

function renderAppointments() {
  const selectedStatus = filter.value;
  const visible = selectedStatus === "all"
    ? appointments
    : appointments.filter((appointment) => appointment.status === selectedStatus);
  appointmentRows.replaceChildren();
  for (const appointment of visible) {
    const row = document.createElement("tr");
    appendCell(row, appointment.patientName, appointment.patientEmail);
    appendCell(row, appointment.service, `${appointment.date} · ${appointment.time}`);
    appendCell(row, appointment.patientPhone);
    appendCell(row, appointment.note || "—");

    const statusCell = document.createElement("td");
    const statusSelect = document.createElement("select");
    statusSelect.setAttribute("aria-label", `Status for ${appointment.patientName}'s ${appointment.service} appointment`);
    for (const status of ["pending", "confirmed", "completed", "cancelled"]) {
      const option = document.createElement("option");
      option.value = status;
      option.textContent = status[0].toUpperCase() + status.slice(1);
      statusSelect.append(option);
    }
    statusSelect.value = appointment.status;
    statusSelect.addEventListener("change", () => updateStatus(appointment.id, statusSelect.value, statusSelect));
    statusCell.append(statusSelect);
    row.append(statusCell);
    appointmentRows.append(row);
  }
  document.querySelector("#empty-state").hidden = visible.length > 0;
  const counts = {
    all: appointments.length,
    pending: appointments.filter((item) => item.status === "pending").length,
    confirmed: appointments.filter((item) => item.status === "confirmed").length,
    completed: appointments.filter((item) => item.status === "completed").length
  };
  const stats = document.querySelector("#stats-grid");
  stats.replaceChildren();
  for (const [label, value] of Object.entries(counts)) {
    const card = document.createElement("div");
    card.className = "stat-card";
    const number = document.createElement("strong");
    number.textContent = String(value);
    const caption = document.createElement("span");
    caption.textContent = label === "all" ? "All appointments" : `${label[0].toUpperCase()}${label.slice(1)}`;
    card.append(number, caption);
    stats.append(card);
  }
}

async function loadAppointments() {
  const message = document.querySelector("#dashboard-message");
  showMessage(message, "Loading appointments…");
  try {
    const data = await api("/api/appointments");
    appointments = data.appointments;
    renderAppointments();
    showMessage(message, "");
  } catch (error) {
    showMessage(message, error.message);
  }
}

async function updateStatus(id, status, select) {
  const message = document.querySelector("#dashboard-message");
  select.disabled = true;
  try {
    await api(`/api/appointments/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status })
    });
    await loadAppointments();
    showMessage(message, "Appointment status updated.", true);
  } catch (error) {
    showMessage(message, error.message);
    select.value = appointments.find((appointment) => appointment.id === id)?.status || "pending";
  } finally {
    select.disabled = false;
  }
}

filter.addEventListener("change", renderAppointments);
document.querySelector("#refresh-button").addEventListener("click", loadAppointments);
document.querySelector("#logout-button").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST", body: "{}" });
    location.reload();
  } catch (error) {
    showMessage(document.querySelector("#dashboard-message"), error.message);
  }
});

initialize().catch((error) => {
  authPanel.hidden = false;
  loginForm.hidden = false;
  showMessage(document.querySelector("#login-message"), error.message);
});
