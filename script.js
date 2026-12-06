const menuToggle = document.querySelector(".menu-toggle");
const primaryNav = document.querySelector("#primary-nav");
const authModal = document.querySelector("#auth-modal");
const bookingModal = document.querySelector("#booking-modal");
const appointmentsModal = document.querySelector("#appointments-modal");
const authMessage = document.querySelector("#auth-message");
const bookingMessage = document.querySelector("#booking-message");
const chatBookingForm = document.querySelector("#chat-booking-form");
const chatbotPanel = document.querySelector("#chat-panel");
const chatLauncher = document.querySelector(".chat-launcher");
const chatClose = document.querySelector(".chat-close");
const chatForm = document.querySelector("#chat-form");
const chatInput = document.querySelector("#chat-input");
const chatMessages = document.querySelector("#chat-messages");
const clinicPhone = "+91 80858 94399";
const phoneLink = "tel:+918085894399";
const whatsappLink = "https://wa.me/918085894399?text=Hi%2C%20I%20would%20like%20to%20book%20an%20appointment%20at%20Dr.%20Asmita%20Dental%20Clinic%20Rau.";
const directionsLink = "https://www.google.com/maps/dir//%27%27/data=!4m7!4m6!1m1!4e2!1m2!1m1!1s0x3962fbc5e4f52987:0x4c272bd232601d0c!3e0";
let currentUser = null;
let resumeChatBooking = false;
let resumeBooking = false;
let accountServicesUnavailable = false;

document.querySelector("#current-year").textContent = String(new Date().getFullYear());

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("The clinic server did not return a valid response. Please refresh and try again.");
  }
  if (!response.ok) throw new Error(data.error || "Request could not be completed.");
  return data;
}

function showMessage(element, message, success = false) {
  element.textContent = message;
  element.classList.toggle("success", success);
}

function openModal(modal) {
  modal.hidden = false;
  document.body.classList.add("modal-open");
  const firstInput = modal.querySelector("input:not([type=hidden]), select, button");
  if (firstInput) firstInput.focus();
}

function closeModal(modal) {
  modal.hidden = true;
  if ([authModal, bookingModal, appointmentsModal].every((item) => item.hidden)) {
    document.body.classList.remove("modal-open");
  }
}

function setAuthMode(mode) {
  const isLogin = mode === "login";
  document.querySelector("#login-form").hidden = !isLogin;
  document.querySelector("#register-form").hidden = isLogin;
  document.querySelector("#login-tab").classList.toggle("is-active", isLogin);
  document.querySelector("#register-tab").classList.toggle("is-active", !isLogin);
  document.querySelector("#login-tab").setAttribute("aria-selected", String(isLogin));
  document.querySelector("#register-tab").setAttribute("aria-selected", String(!isLogin));
  document.querySelector("#auth-modal-title").textContent = isLogin ? "Welcome back" : "Create your account";
  showMessage(authMessage, "");
}

function openAuthModal(mode = "login") {
  setAuthMode(mode);
  openModal(authModal);
}

function setMinimumBookingDate() {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
  for (const dateInput of document.querySelectorAll('input[type="date"]')) {
    dateInput.min = today;
  }
}

function openBookingModal() {
  if (!currentUser || currentUser.role !== "patient") {
    resumeChatBooking = false;
    resumeBooking = true;
    openAuthModal();
    showMessage(
      authMessage,
      accountServicesUnavailable
        ? "Appointment booking is unavailable until MySQL is configured."
        : "Log in or create a patient account to request an appointment."
    );
    return;
  }
  showMessage(bookingMessage, "");
  openModal(bookingModal);
}

function updateAccountControls() {
  const accountTrigger = document.querySelector("#account-trigger");
  const appointmentTrigger = document.querySelector("#my-appointments-trigger");
  const adminLink = document.querySelector("#admin-dashboard-link");
  const logoutTrigger = document.querySelector("#logout-trigger");
  accountTrigger.hidden = Boolean(currentUser);
  appointmentTrigger.hidden = !currentUser || currentUser.role !== "patient";
  adminLink.hidden = !currentUser || currentUser.role !== "admin";
  logoutTrigger.hidden = !currentUser;
  if (currentUser) {
    appointmentTrigger.textContent = `${currentUser.name.split(/\s+/)[0]}'s appointments`;
    logoutTrigger.textContent = "Sign out";
  }
}

async function initialize() {
  setMinimumBookingDate();
  const { user } = await api("/api/me");
  currentUser = user;
  updateAccountControls();
}

menuToggle.addEventListener("click", () => {
  const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
  menuToggle.setAttribute("aria-expanded", String(!isOpen));
  menuToggle.setAttribute("aria-label", isOpen ? "Open navigation" : "Close navigation");
  primaryNav.classList.toggle("is-open", !isOpen);
});

primaryNav.addEventListener("click", (event) => {
  if (event.target.closest("a") || event.target.closest("button")) {
    primaryNav.classList.remove("is-open");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open navigation");
  }
});

document.querySelectorAll("[data-booking-open]").forEach((button) => {
  button.addEventListener("click", (event) => {
    event.preventDefault();
    openBookingModal();
  });
});

document.querySelector("#account-trigger").addEventListener("click", () => {
  resumeBooking = false;
  resumeChatBooking = false;
  openAuthModal();
  if (accountServicesUnavailable) {
    showMessage(authMessage, "Patient accounts are unavailable until MySQL is configured.");
  }
});
document.querySelector("#login-tab").addEventListener("click", () => setAuthMode("login"));
document.querySelector("#register-tab").addEventListener("click", () => setAuthMode("register"));
document.querySelectorAll("[data-modal-close]").forEach((button) => {
  button.addEventListener("click", () => closeModal(button.closest(".modal-backdrop")));
});
document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) closeModal(backdrop);
  });
});

function afterLogin(user) {
  currentUser = user;
  updateAccountControls();
  closeModal(authModal);
  if (resumeChatBooking) {
    resumeChatBooking = false;
    showChatBookingForm();
    setChatOpen(true);
  } else if (resumeBooking) {
    resumeBooking = false;
    openBookingModal();
  }
}

document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = new FormData(form);
  showMessage(authMessage, "");
  try {
    const data = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ email: values.get("email"), password: values.get("password") })
    });
    if (data.user.role !== "patient") {
      await api("/api/logout", { method: "POST", body: "{}" });
      throw new Error("Please use the admin login at /admin for this account.");
    }
    afterLogin(data.user);
    form.reset();
  } catch (error) {
    showMessage(authMessage, error.message);
  }
});

document.querySelector("#register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = new FormData(form);
  showMessage(authMessage, "");
  try {
    const data = await api("/api/register", {
      method: "POST",
      body: JSON.stringify({
        name: values.get("name"),
        phone: values.get("phone"),
        email: values.get("email"),
        password: values.get("password")
      })
    });
    afterLogin(data.user);
    form.reset();
  } catch (error) {
    showMessage(authMessage, error.message);
  }
});

function formatAppointmentDate(date) {
  const parsed = new Date(`${date}T00:00:00`);
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(parsed);
}

document.querySelector("#booking-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = new FormData(form);
  const submitButton = form.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  showMessage(bookingMessage, "Sending your request…");
  try {
    const data = await api("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        service: values.get("service"),
        date: values.get("date"),
        time: values.get("time"),
        note: values.get("note")
      })
    });
    showMessage(bookingMessage, `Request saved for ${formatAppointmentDate(data.appointment.date)} at ${data.appointment.time}. The clinic will contact you to confirm.`, true);
    form.reset();
    setMinimumBookingDate();
  } catch (error) {
    showMessage(bookingMessage, error.message);
    if (error.message.includes("log in")) {
      closeModal(bookingModal);
      openAuthModal();
    }
  } finally {
    submitButton.disabled = false;
  }
});

function renderPatientAppointments(items) {
  const list = document.querySelector("#patient-appointments");
  list.replaceChildren();
  if (items.length === 0) {
    const empty = document.createElement("p");
    empty.className = "patient-empty";
    empty.textContent = "You haven’t requested an appointment yet.";
    list.append(empty);
    return;
  }
  for (const appointment of items) {
    const card = document.createElement("article");
    card.className = "patient-appointment-card";
    const service = document.createElement("strong");
    service.textContent = appointment.service;
    const status = document.createElement("span");
    status.className = "appointment-status";
    status.textContent = appointment.status;
    const dateTime = document.createElement("small");
    dateTime.textContent = `${formatAppointmentDate(appointment.date)} · ${appointment.time}`;
    const details = document.createElement("small");
    details.textContent = appointment.note ? `Note: ${appointment.note}` : "No note added";
    card.append(service, status, dateTime, details);
    if (appointment.status === "pending") {
      const cancel = document.createElement("button");
      cancel.className = "appointment-cancel";
      cancel.type = "button";
      cancel.textContent = "Cancel request";
      cancel.addEventListener("click", () => cancelAppointment(appointment.id));
      card.append(cancel);
    }
    list.append(card);
  }
}

async function loadPatientAppointments() {
  const message = document.querySelector("#appointments-message");
  showMessage(message, "Loading your appointments…");
  openModal(appointmentsModal);
  try {
    const data = await api("/api/appointments");
    renderPatientAppointments(data.appointments);
    showMessage(message, "");
  } catch (error) {
    showMessage(message, error.message);
  }
}

async function cancelAppointment(id) {
  const message = document.querySelector("#appointments-message");
  try {
    await api(`/api/appointments/${id}/cancel`, { method: "PATCH", body: "{}" });
    showMessage(message, "Appointment request cancelled.", true);
    const data = await api("/api/appointments");
    renderPatientAppointments(data.appointments);
  } catch (error) {
    showMessage(message, error.message);
  }
}

document.querySelector("#my-appointments-trigger").addEventListener("click", loadPatientAppointments);
document.querySelector("#logout-trigger").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST", body: "{}" });
    currentUser = null;
    updateAccountControls();
    showMessage(authMessage, "You have signed out.", true);
  } catch (error) {
    openAuthModal();
    showMessage(authMessage, error.message);
  }
});

function setChatOpen(isOpen) {
  chatbotPanel.hidden = !isOpen;
  chatLauncher.setAttribute("aria-expanded", String(isOpen));
  chatLauncher.setAttribute("aria-label", isOpen ? "Close clinic assistant" : "Open clinic assistant");
  if (isOpen) chatInput.focus();
}

chatLauncher.addEventListener("click", () => setChatOpen(chatbotPanel.hidden));
chatClose.addEventListener("click", () => {
  setChatOpen(false);
  chatLauncher.focus();
});

function addMessage(text, className = "bot-message") {
  const message = document.createElement("div");
  message.className = `chat-message ${className}`;
  const links = className === "bot-message"
    ? text.matchAll(/(https:\/\/www\.google\.com\/maps\/dir\/[^\s]+|https:\/\/wa\.me\/918085894399(?:\?[^\s]+)?|tel:\+918085894399)/g)
    : [];
  let lastIndex = 0;
  for (const match of links) {
    message.append(document.createTextNode(text.slice(lastIndex, match.index)));
    const link = document.createElement("a");
    link.href = match[0];
    link.textContent = match[0].startsWith("tel:")
      ? clinicPhone
      : match[0].startsWith("https://wa.me/")
        ? "Message on WhatsApp"
        : "Open directions";
    if (match[0].startsWith("https:")) {
      link.target = "_blank";
      link.rel = "noreferrer";
    }
    message.append(link);
    lastIndex = match.index + match[0].length;
  }
  message.append(document.createTextNode(text.slice(lastIndex)));
  chatMessages.append(message);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function showChatBookingForm() {
  if (!currentUser || currentUser.role !== "patient") {
    if (accountServicesUnavailable) {
      addMessage("Appointment booking is currently unavailable because the clinic database is not configured.", "bot-message");
      openAuthModal();
      showMessage(authMessage, "Patient accounts and booking are unavailable until MySQL is configured.");
      return;
    }
    resumeChatBooking = true;
    addMessage("Please log in or create a patient account first. After login, you can request an appointment here.");
    openAuthModal();
    return;
  }
  chatBookingForm.hidden = false;
  setMinimumBookingDate();
  addMessage("Choose your service and preferred date and time below. Your request will be saved and the clinic will confirm it.");
  chatBookingForm.querySelector("select").focus();
}

function getAssistantReply(question) {
  const text = question.toLowerCase();
  if (/\b(hours?|timings?|open|closing|sunday|weekend)\b/.test(text)) {
    return "The clinic has a morning session until 2:00 PM and reopens at 5:30 PM. Exact opening and closing times and Sunday availability are not listed, so please call to confirm.";
  }
  if (/\b(where|address|location|directions?|map|ra[u]?)\b/.test(text)) {
    return `We’re at 1501, Sai Vihar Colony, Rau, Indore, Madhya Pradesh 453331. Get directions: ${directionsLink}`;
  }
  if (/\b(book|appointment|schedule)\b/.test(text)) return null;
  if (/\b(call|phone|contact|number)\b/.test(text)) {
    return `Call ${clinicPhone}: ${phoneLink} or message us on WhatsApp: ${whatsappLink}`;
  }
  if (/\b(root canal|rct)\b/.test(text)) {
    return `Root canal treatment is one of the clinic’s services. Call ${clinicPhone} to discuss your needs or request an appointment.`;
  }
  if (/\b(implant|implants)\b/.test(text)) {
    return `The clinic offers dental implant treatment. Call ${clinicPhone} to ask about an appointment.`;
  }
  if (/\b(extract|extraction|remove|removal)\b/.test(text)) {
    return `The clinic provides tooth extractions with a gentle approach. Call ${clinicPhone} to discuss an appointment.`;
  }
  if (/\b(kid|kids|child|children|pediatric|paediatric)\b/.test(text)) {
    return `Children are welcome, and the clinic offers patient, gentle kids dentistry. Call ${clinicPhone} to arrange a visit.`;
  }
  if (/\b(clean|cleaning|scale|scaling|polish|polishing|check.?up|checkup)\b/.test(text)) {
    return `The clinic offers professional cleaning and routine dental check-ups. Call ${clinicPhone} to book.`;
  }
  if (/\b(fill|filling|cavity|cavities)\b/.test(text)) {
    return `The clinic offers protective fillings and cavity care. Call ${clinicPhone} to discuss a check-up.`;
  }
  if (/\b(service|services|treatment|treatments|do you offer)\b/.test(text)) {
    return "Services include root canal treatment, dental implants, tooth extractions, kids dentistry, professional cleaning and check-ups, and fillings.";
  }
  if (/\b(hi|hello|hey|namaste)\b/.test(text)) {
    return "Hello! I can help with clinic hours, location, services, or appointment requests. What would you like to know?";
  }
  if (/\b(pain|hurt|hurting|swollen|bleed|bleeding|emergency|urgent|diagnos|medicine|medication)\b/.test(text)) {
    return `I can’t assess symptoms or give medical advice. Please contact the clinic at ${clinicPhone}: ${phoneLink} or on WhatsApp: ${whatsappLink}`;
  }
  return `I’m not sure about that. I can help with services, clinic hours, location, and appointments. For other questions, please call ${clinicPhone}: ${phoneLink}`;
}

function answerQuestion(question) {
  const cleanQuestion = question.trim();
  if (!cleanQuestion) return;
  addMessage(cleanQuestion, "user-message");
  if (/\b(book|appointment|schedule)\b/i.test(cleanQuestion)) {
    showChatBookingForm();
    return;
  }
  addMessage(getAssistantReply(cleanQuestion), "bot-message");
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  answerQuestion(chatInput.value);
  chatInput.value = "";
  chatInput.focus();
});

document.querySelector(".quick-questions").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  answerQuestion(button.textContent);
});

chatBookingForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentUser || currentUser.role !== "patient") {
    showChatBookingForm();
    return;
  }
  const values = new FormData(chatBookingForm);
  const submitButton = chatBookingForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  addMessage("Sending your appointment request…", "bot-message");
  try {
    const data = await api("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        service: values.get("service"),
        date: values.get("date"),
        time: values.get("time")
      })
    });
    chatBookingForm.reset();
    chatBookingForm.hidden = true;
    addMessage(`Your ${data.appointment.service} request for ${formatAppointmentDate(data.appointment.date)} at ${data.appointment.time} has been saved as pending. The clinic will contact you to confirm.`, "bot-message");
  } catch (error) {
    addMessage(error.message, "bot-message");
  } finally {
    submitButton.disabled = false;
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (!chatbotPanel.hidden) {
      setChatOpen(false);
      chatLauncher.focus();
    }
    for (const modal of [authModal, bookingModal, appointmentsModal]) {
      if (!modal.hidden) closeModal(modal);
    }
  }
});

initialize().catch((error) => {
  console.error("Could not load clinic account:", error);
  accountServicesUnavailable = true;
});
