const form = document.querySelector("#resume-form");
const storageKey = "meu-curriculo-data-v1";
const libraryStorageKey = "meu-curriculo-library-v1";
try {
  localStorage.removeItem("meu-curriculo-gemini-api-key-v1");
} catch (error) {
  console.warn("Não foi possível apagar a antiga chave do Gemini deste navegador.", error);
}
const steps = [...document.querySelectorAll(".wizard-step")];
const stepLinks = [...document.querySelectorAll(".step-link")];
const experienceList = document.querySelector("#experience-list");
const educationList = document.querySelector("#education-list");
const courseList = document.querySelector("#course-list");
const skillList = document.querySelector("#skill-list");
const libraryDialog = document.querySelector("#resume-library-dialog");
const resumeLibraryList = document.querySelector("#resume-library-list");
const resumeLibrarySummary = document.querySelector("#resume-library-summary");
const resumeLibraryError = document.querySelector("#resume-library-error");
const resumeCount = document.querySelector("#resume-count");
const newResumeButton = document.querySelector("#new-resume-button");
const libraryActiveCount = document.querySelector("#library-active-count");
const libraryTrashCount = document.querySelector("#library-trash-count");

const authDialog = document.querySelector("#auth-dialog");
const authEmailInput = document.querySelector("#auth-email");
const authPasswordInput = document.querySelector("#auth-password");
const authError = document.querySelector("#auth-error");
const authLoginButton = document.querySelector("#auth-login-button");
const authRegisterButton = document.querySelector("#auth-register-button");
const closeAuthDialogButton = document.querySelector("#close-auth-dialog");

let authPending = false;

const firebaseConfig = {
  apiKey: "AIzaSyA5MZas32NHKJ55z3iVREL1EgXt5qPKS7g",
  authDomain: "meu-curriculo-1f981.firebaseapp.com",
  projectId: "meu-curriculo-1f981",
  storageBucket: "meu-curriculo-1f981.firebasestorage.app",
  messagingSenderId: "342966121939",
  appId: "1:342966121939:web:3b425697673c2d4c2c2b26",
  measurementId: "G-4PCQB9BL88"
};

let firebaseApp = null;
let auth = null;
let db = null;
let syncEnabled = false;
let firestoreUnsubscribe = null;
let currentUser = null;

try {
  firebaseApp = firebase.initializeApp(firebaseConfig);
  auth = firebase.auth();
  db = firebase.firestore();
  syncEnabled = true;
  console.log("Firebase inicializado com sucesso");
} catch (e) {
  console.warn("Firebase não pôde ser inicializado, usando apenas localStorage.", e);
}

async function ensureAuthenticated() {
  if (!syncEnabled || !auth) return null;
  try {
    await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
    const user = auth.currentUser;
    if (user) {
      currentUser = user;
      return user;
    }
    authDialog.showModal();
    return new Promise((resolve) => {
      const onLogin = async () => {
        const email = authEmailInput.value.trim();
        const password = authPasswordInput.value.trim();
        if (!email || !password) {
          authError.textContent = "Preencha e-mail e senha.";
          authError.hidden = false;
          return;
        }
        authError.hidden = true;
        authPending = true;
        try {
          const cred = await auth.signInWithEmailAndPassword(email, password);
          currentUser = cred.user;
          authDialog.close();
          authPending = false;
          resolve(currentUser);
        } catch (e) {
          authPending = false;
          if (e.code === "auth/user-not-found" || e.code === "auth/wrong-password") {
            try {
              const cred = await auth.createUserWithEmailAndPassword(email, password);
              currentUser = cred.user;
              authDialog.close();
              resolve(currentUser);
            } catch (e2) {
              authError.textContent = "Não foi possível criar conta: " + (e2.message || "erro desconhecido");
              authError.hidden = false;
              resolve(null);
            }
          } else {
            authError.textContent = "Erro ao entrar: " + (e.message || "erro desconhecido");
            authError.hidden = false;
            resolve(null);
          }
        }
      };
      const onRegister = async () => {
        const email = authEmailInput.value.trim();
        const password = authPasswordInput.value.trim();
        if (!email || !password) {
          authError.textContent = "Preencha e-mail e senha.";
          authError.hidden = false;
          return;
        }
        authError.hidden = true;
        authPending = true;
        try {
          const cred = await auth.createUserWithEmailAndPassword(email, password);
          currentUser = cred.user;
          authDialog.close();
          authPending = false;
          resolve(currentUser);
        } catch (e) {
          authPending = false;
          authError.textContent = "Não foi possível criar conta: " + (e.message || "erro desconhecido");
          authError.hidden = false;
          resolve(null);
        }
      };
      const onClose = () => {
        if (!authPending) resolve(null);
      };
      authLoginButton.addEventListener("click", onLogin, { once: true });
      authRegisterButton.addEventListener("click", onRegister, { once: true });
      closeAuthDialogButton.addEventListener("click", onClose, { once: true });
      authDialog.addEventListener("close", onClose, { once: true });
    });
  } catch (e) {
    console.warn("Não foi possível autenticar no Firebase", e);
    return null;
  }
}

function userPath() {
  return currentUser ? `users/${currentUser.uid}` : null;
}

async function loadLibraryFromFirestore() {
  if (!syncEnabled || !db || !currentUser) return { resumes: [], trash: [], currentId: null };
  try {
    const snap = await db.collection("users").doc(currentUser.uid).collection("resumes").get();
    const resumes = [];
    const trash = [];
    let currentId = null;
    snap.forEach((doc) => {
      const r = doc.data();
      if (!r) return;
      const record = { id: r.id || doc.id, createdAt: r.createdAt, updatedAt: r.updatedAt, data: normalizeResumeData(r.data || {}) };
      if (r.trashed) {
        record.deletedAt = r.deletedAt;
        trash.push(record);
      } else {
        resumes.push(record);
        if (r.isCurrent) currentId = record.id;
      }
    });
    return { resumes, trash, currentId };
  } catch (e) {
    console.warn("Falha ao carregar biblioteca do Firestore", e);
    return { resumes: [], trash: [], currentId: null };
  }
}

async function saveLibraryToFirestore() {
  if (!syncEnabled || !db || !currentUser) return;
  try {
    const batch = db.batch();
    const userResumesRef = db.collection("users").doc(currentUser.uid).collection("resumes");

    const existingIds = new Set();
    const snap = await userResumesRef.get();
    snap.forEach((doc) => existingIds.add(doc.id));

    resumes.forEach((r) => {
      const ref = userResumesRef.doc(r.id);
      batch.set(ref, {
        id: r.id,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        isCurrent: r.id === currentResumeId,
        trashed: false,
        deletedAt: null,
        data: r.data
      }, { merge: true });
      existingIds.delete(r.id);
    });

    trash.forEach((r) => {
      const ref = userResumesRef.doc(r.id);
      batch.set(ref, {
        id: r.id,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        isCurrent: false,
        trashed: true,
        deletedAt: r.deletedAt,
        data: r.data
      }, { merge: true });
      existingIds.delete(r.id);
    });

    existingIds.forEach((id) => {
      batch.delete(userResumesRef.doc(id));
    });

    await batch.commit();
  } catch (e) {
    console.warn("Falha ao salvar biblioteca no Firestore", e);
  }
}

async function saveCurrentResumeDataToFirestore() {
  if (!syncEnabled || !db || !currentUser || !currentResumeId) return;
  try {
    const resume = resumes.find((r) => r.id === currentResumeId);
    if (!resume) return;
    await db.collection("users").doc(currentUser.uid).collection("resumes").doc(currentResumeId).set({
      id: currentResumeId,
      createdAt: resume.createdAt,
      updatedAt: resume.updatedAt,
      isCurrent: true,
      trashed: false,
      deletedAt: null,
      data: resume.data
    }, { merge: true });
  } catch (e) {
    console.warn("Falha ao salvar currículo atual no Firestore", e);
  }
}

function listenFirestoreLibrary() {
  if (!syncEnabled || !db || !currentUser) return;
  firestoreUnsubscribe = db.collection("users").doc(currentUser.uid).collection("resumes")
    .onSnapshot((snap) => {
      const resumesList = [];
      const trashList = [];
      let newCurrentId = null;
      snap.forEach((doc) => {
        const r = doc.data();
        if (!r) return;
        const record = { id: r.id || doc.id, createdAt: r.createdAt, updatedAt: r.updatedAt, data: normalizeResumeData(r.data || {}) };
        if (r.trashed) {
          record.deletedAt = r.deletedAt;
          trashList.push(record);
        } else {
          resumesList.push(record);
          if (r.isCurrent) newCurrentId = record.id;
        }
      });
      resumes = resumesList;
      trash = trashList;
      if (newCurrentId) currentResumeId = newCurrentId;
      const current = resumes.find((r) => r.id === currentResumeId);
      if (current) data = current.data;
      else if (resumes.length) { currentResumeId = resumes[0].id; data = resumes[0].data; }
      else data = readSavedData();
      renderResumeLibrary();
      setFormValues();
      renderLivePreview();
    }, (e) => {
      console.warn("Erro ao ouvir biblioteca do Firestore", e);
    });
}

function stopFirestoreLibrary() {
  if (firestoreUnsubscribe) {
    firestoreUnsubscribe();
    firestoreUnsubscribe = null;
  }
}

const photoInput = document.querySelector("#photo-input");
const removePhotoButton = document.querySelector("#remove-photo");
let companyLogoPreviewTimer;
const templateLabels = {
  classic: "Clássico",
  modern: "Moderno",
  minimal: "Minimalista",
  "two-column": "Duas colunas",
  "dark-sidebar": "Barra escura",
  "color-sidebar": "Barra verde",
  "color-header": "Faixa colorida",
  "photo-header": "Com foto",
  timeline: "Linha do tempo"
};

const companyLogoDomains = new Map([
  ["magalu", "magazineluiza.com.br"],
  ["magazine luiza", "magazineluiza.com.br"],
  ["magazine luiza magalu", "magazineluiza.com.br"],
  ["kabum", "kabum.com.br"],
  ["rolemar", "rolemar.com.br"]
]);

const initialData = {
  name: "",
  title: "",
  email: "",
  phone: "",
  location: "",
  summary: "",
  skills: [],
  template: "classic",
  experience: [],
  education: [],
  complementaryActivities: "",
  complementaryCourses: [],
  birthDate: "",
  showBirthDate: false,
  photo: "",
  summaryType: "professional"
};

function normalizeResumeData(savedData) {
  const skills = Array.isArray(savedData.skills)
    ? savedData.skills
    : String(savedData.skills || "").split(",").map((skill) => skill.trim()).filter(Boolean);
  let complementaryCourses = savedData.complementaryCourses;
  if (typeof complementaryCourses === "string") {
    complementaryCourses = complementaryCourses
      .split(/\n/)
      .map((name) => name.replace(/^[•\-]\s*/, "").trim())
      .filter(Boolean)
      .map((name) => ({ name, institution: "", status: "" }));
  } else if (!Array.isArray(complementaryCourses)) {
    complementaryCourses = [];
  } else {
    complementaryCourses = complementaryCourses.map((course) => typeof course === "string"
      ? { name: course, institution: "", status: "" }
      : course).filter((course) => course?.name);
  }
  return { ...initialData, ...savedData, skills, complementaryCourses };
}

function createResumeId() {
  return `resume-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeResumeCreatedAt(resume) {
  const savedDate = new Date(resume.createdAt || "");
  if (!Number.isNaN(savedDate.getTime())) return savedDate.toISOString();

  const idTimestamp = Number.parseInt(resume.id.match(/^resume-([a-z0-9]+)-/i)?.[1] || "", 36);
  const idDate = new Date(idTimestamp);
  if (Number.isSafeInteger(idTimestamp) && !Number.isNaN(idDate.getTime())) return idDate.toISOString();

  const updatedDate = new Date(resume.updatedAt);
  return Number.isNaN(updatedDate.getTime()) ? new Date().toISOString() : updatedDate.toISOString();
}

function readSavedData() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return { ...initialData };
    const parsed = JSON.parse(saved);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Os dados salvos não têm o formato esperado.");
    return normalizeResumeData(parsed);
  } catch (error) {
    console.warn("Não foi possível carregar os dados salvos do currículo.", error);
    return { ...initialData };
  }
}

let libraryLoadError = null;

function readResumeLibrary() {
  try {
    const savedLibrary = localStorage.getItem(libraryStorageKey);
    if (savedLibrary) {
      const parsed = JSON.parse(savedLibrary);
      const validRecords = Array.isArray(parsed?.resumes)
        && parsed.resumes.every((record) => record && typeof record.id === "string" && record.id
          && typeof record.updatedAt === "string" && record.data && typeof record.data === "object" && !Array.isArray(record.data));
      const validTrash = parsed?.trash === undefined || (
        Array.isArray(parsed.trash)
        && parsed.trash.every((record) => record && typeof record.id === "string" && record.id
          && typeof record.deletedAt === "string" && record.data && typeof record.data === "object" && !Array.isArray(record.data))
      );
      const uniqueIds = validRecords && new Set(parsed.resumes.map((record) => record.id)).size === parsed.resumes.length;
      if (parsed?.version !== 1 || !validRecords || !uniqueIds
        || !validTrash
        || (parsed.currentId && !parsed.resumes.some((record) => record.id === parsed.currentId))) {
        throw new Error("A biblioteca de currículos está inválida ou usa uma versão não reconhecida.");
      }
      return {
        resumes: parsed.resumes.map((record) => ({
          ...record,
          createdAt: normalizeResumeCreatedAt(record),
          data: normalizeResumeData(record.data)
        })),
        trash: (parsed.trash || []).map((record) => ({
          ...record,
          createdAt: normalizeResumeCreatedAt(record),
          data: normalizeResumeData(record.data)
        })),
        currentId: parsed.currentId || null
      };
    }

    const legacyData = localStorage.getItem(storageKey);
    if (!legacyData) return { resumes: [], trash: [], currentId: null };
    const parsedLegacyData = JSON.parse(legacyData);
    if (!parsedLegacyData || typeof parsedLegacyData !== "object" || Array.isArray(parsedLegacyData)) {
      throw new Error("Os dados antigos do currículo não têm o formato esperado.");
    }
    const now = new Date().toISOString();
    const record = { id: createResumeId(), createdAt: now, updatedAt: now, data: normalizeResumeData(parsedLegacyData) };
    const migratedLibrary = { version: 1, currentId: record.id, resumes: [record] };
    localStorage.setItem(libraryStorageKey, JSON.stringify(migratedLibrary));
    return { resumes: migratedLibrary.resumes, trash: [], currentId: migratedLibrary.currentId };
  } catch (error) {
    libraryLoadError = error;
    console.error("Não foi possível carregar a biblioteca de currículos.", error);
    return { resumes: [], trash: [], currentId: null };
  }
}

const loadedLibrary = readResumeLibrary();
let resumes = loadedLibrary.resumes;
let trash = loadedLibrary.trash;
let currentResumeId = loadedLibrary.currentId;
let data = resumes.find((resume) => resume.id === currentResumeId)?.data || readSavedData();
let lastSaveError = null;
let activeStep = 0;
let libraryView = "active";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function resumeDisplayName(resume) {
  const name = resume.data.name?.trim();
  const role = resume.data.title?.trim();
  return [name || "Currículo sem nome", role].filter(Boolean).join(" — ");
}

async function persistResumeLibrary() {
  if (libraryLoadError) throw new Error("A biblioteca não pôde ser carregada e não será sobrescrita.");
  localStorage.setItem(libraryStorageKey, JSON.stringify({
    version: 1,
    currentId: currentResumeId,
    resumes,
    trash
  }));
  await saveLibraryToFirestore();
}

function renderResumeLibrary() {
  resumeCount.textContent = String(resumes.length);
  libraryActiveCount.textContent = String(resumes.length);
  libraryTrashCount.textContent = String(trash.length);
  resumeLibrarySummary.textContent = `${resumes.length} ${resumes.length === 1 ? "currículo salvo" : "currículos salvos"} na nuvem (sincronizado em todos os dispositivos)`;
  resumeLibraryError.hidden = !libraryLoadError;
  newResumeButton.disabled = Boolean(libraryLoadError);
  document.querySelectorAll("[data-library-view]").forEach((tab) => {
    const active = tab.dataset.libraryView === libraryView;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });

  if (libraryLoadError) {
    resumeLibraryError.textContent = "Não foi possível carregar a biblioteca. Seu currículo atual continua disponível, mas não será possível salvar ou abrir currículos da biblioteca até o problema ser resolvido.";
    resumeLibraryList.innerHTML = "";
    return;
  }

  if (libraryView === "trash") {
    if (!trash.length) {
      resumeLibraryList.innerHTML = '<p class="resume-library-empty">A lixeira está vazia.</p>';
      return;
    }
    const trashMarkup = [...trash].sort((first, second) => (second.deletedAt || "").localeCompare(first.deletedAt || "")).map((resume) => {
      const deletedAt = new Date(resume.deletedAt);
      const dateLabel = Number.isNaN(deletedAt.getTime())
        ? "Data de exclusão indisponível"
        : `Enviado para a lixeira em ${deletedAt.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`;
      return `<article class="resume-library-card">
        <div>
          <strong>${escapeHtml(resumeDisplayName(resume))}</strong>
          <small>${dateLabel}</small>
        </div>
        <div class="resume-library-actions">
          <button class="button library-trash-button" type="button" data-restore-resume="${escapeHtml(resume.id)}">Restaurar</button>
          <button class="button library-delete-button" type="button" data-delete-resume="${escapeHtml(resume.id)}">Excluir definitivamente</button>
        </div>
      </article>`;
    }).join("");
    resumeLibraryList.innerHTML = `<button class="button library-empty-trash" type="button" data-empty-trash>Excluir todos os currículos da lixeira</button>${trashMarkup}`;
    return;
  }

  if (!resumes.length) {
    resumeLibraryList.innerHTML = '<p class="resume-library-empty">Nenhum currículo salvo ainda. Crie um para começar sua biblioteca.</p>';
    return;
  }

  const orderedResumes = [...resumes].sort((first, second) => (second.updatedAt || "").localeCompare(first.updatedAt || ""));
  resumeLibraryList.innerHTML = orderedResumes.map((resume) => {
    const updatedAt = new Date(resume.updatedAt);
    const dateLabel = Number.isNaN(updatedAt.getTime())
      ? "Data de atualização indisponível"
      : `Atualizado em ${updatedAt.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`;
    const isCurrent = resume.id === currentResumeId;
    return `<article class="resume-library-card${isCurrent ? " current" : ""}">
      <div>
        <strong>${escapeHtml(resumeDisplayName(resume))}</strong>
        <small>${dateLabel}${isCurrent ? " · Em edição" : ""}</small>
      </div>
      <div class="resume-library-actions">
        <button class="button button-secondary" type="button" data-open-resume="${escapeHtml(resume.id)}">${isCurrent ? "Continuar editando" : "Abrir para editar"}</button>
        <button class="button library-delete-button" type="button" data-trash-resume="${escapeHtml(resume.id)}">Excluir</button>
      </div>
    </article>`;
  }).join("");
}

async function saveCurrentResume() {
  const now = new Date().toISOString();
  if (!currentResumeId) {
    currentResumeId = createResumeId();
    resumes.unshift({ id: currentResumeId, createdAt: now, updatedAt: now, data });
  }
  const resume = resumes.find((item) => item.id === currentResumeId);
  if (!resume) throw new Error("O currículo atual não foi encontrado na biblioteca.");
  resume.data = data;
  resume.createdAt = normalizeResumeCreatedAt(resume);
  resume.updatedAt = now;
  await persistResumeLibrary();
  await saveCurrentResumeDataToFirestore();
}

function renderEntry(type, entry = {}, index = 0) {
  const isExperience = type === "experience";
  const title = isExperience
    ? entry.role || entry.company || "Nova experiência"
    : entry.course || entry.institution || "Nova formação";
  const period = [entry.startMonth && `${entry.startMonth} ${entry.startYear}`, entry.current ? "Atual" : entry.endMonth && `${entry.endMonth} ${entry.endYear}`].filter(Boolean).join(" – ") || entry.period || "";
  const fields = isExperience
    ? `<div class="entry-grid">
        <label class="entry-field">Empresa<input data-key="company" placeholder="Nome da empresa" value="${escapeHtml(entry.company)}"></label>
        <label class="entry-field">Cargo<input data-key="role" placeholder="Seu cargo" value="${escapeHtml(entry.role)}"></label>
        <label class="entry-field entry-wide">Site da empresa (opcional)<input data-key="companyWebsite" type="url" placeholder="https://empresa.com.br" value="${escapeHtml(entry.companyWebsite)}"><small class="entry-field-hint">Magalu, KaBuM! e Rolemar são reconhecidas automaticamente; para outras empresas, informe o site.</small></label>
      <label class="entry-field entry-wide">Descrição das atividades e conquistas<textarea data-key="description" rows="4" placeholder="Descreva suas principais atividades e conquistas">${escapeHtml(entry.description)}</textarea></label>
        <label class="entry-field">Data de Início<input data-key="startDate" type="month" value="${escapeHtml(entry.startDate)}"></label>
        <label class="entry-field">Data de Término<input data-key="endDate" type="month" value="${escapeHtml(entry.endDate)}"></label>
        <label class="current-check entry-wide"><input data-key="current" type="checkbox" ${entry.current ? "checked" : ""}> Trabalho aqui atualmente</label>
      </div>`
    : `<div class="entry-grid">
        <label class="entry-field entry-wide">Formação<input data-key="course" placeholder="Ex.: Ensino Médio, Bacharelado em..." value="${escapeHtml(entry.course)}"></label>
        <label class="entry-field">Instituição<input data-key="institution" placeholder="Nome da instituição" value="${escapeHtml(entry.institution)}"></label>
        <label class="entry-field">Status<select data-key="status"><option value="">Selecione</option><option ${entry.status === "Completo" ? "selected" : ""}>Completo</option><option ${entry.status === "Em andamento" ? "selected" : ""}>Em andamento</option><option ${entry.status === "Incompleto" ? "selected" : ""}>Incompleto</option></select></label>
        <label class="entry-field">Data de Início<input data-key="startDate" type="month" value="${escapeHtml(entry.startDate)}"></label>
        <label class="entry-field">Data de Conclusão<input data-key="endDate" type="month" value="${escapeHtml(entry.endDate)}"></label>
        <label class="entry-field entry-wide">Resumo<textarea data-key="description" rows="3" placeholder="Conte um pouco sobre esta formação">${escapeHtml(entry.description)}</textarea></label>
      </div>`;
  return `<article class="wizard-entry" data-entry-index="${index}">
    <div class="entry-header">
      <button class="entry-summary" type="button" aria-expanded="true">
        <span class="entry-summary-main"><span class="drag-mark" aria-hidden="true">⠿</span><span class="entry-summary-text">${escapeHtml(title)}${period ? ` · ${escapeHtml(period)}` : ""}</span></span>
        <span class="entry-controls"><span class="entry-chevron" aria-hidden="true">⌃</span></span>
      </button>
      <button class="delete-entry" type="button" aria-label="Remover ${isExperience ? "experiência" : "formação"}">▣</button>
    </div>
    <div class="entry-body">${fields}</div>
  </article>`;
}

function renderEntries(type) {
  const container = type === "experience" ? experienceList : educationList;
  const entries = data[type] || [];
  container.innerHTML = entries.map((entry, index) => renderEntry(type, entry, index)).join("");
}

function renderSkills() {
  skillList.innerHTML = (data.skills || []).map((skill, index) => `<article class="wizard-entry skill-entry" data-skill-index="${index}">
    <div class="entry-header">
      <button class="entry-summary" type="button" aria-expanded="false">
        <span class="entry-summary-main"><span class="drag-mark" aria-hidden="true">⠿</span><span class="entry-summary-text">${escapeHtml(typeof skill === "string" ? skill : skill.name || "")}</span></span>
        <span class="entry-controls"><span class="entry-chevron" aria-hidden="true">⌄</span></span>
      </button>
      <button class="delete-entry" type="button" aria-label="Remover habilidade">▣</button>
    </div>
    <div class="entry-body" hidden>
      <label class="entry-field">Nome da Habilidade<input data-key="name" value="${escapeHtml(typeof skill === "string" ? skill : skill.name || "")}"></label>
      <label class="entry-field">Nível<select data-key="level"><option value="">Selecione</option>${["Básico", "Intermediário", "Avançado", "Especialista"].map((level) => `<option ${skill.level === level ? "selected" : ""}>${level}</option>`).join("")}</select></label>
    </div>
  </article>`).join("");
}

function renderCourses() {
  courseList.innerHTML = (data.complementaryCourses || []).map((course, index) => {
    const name = typeof course === "string" ? course : course.name || "";
    const institution = typeof course === "string" ? "" : course.institution || "";
    const status = typeof course === "string" ? "" : course.status || "";
    return `<article class="wizard-entry course-entry" data-course-index="${index}">
      <div class="entry-header">
        <button class="entry-summary" type="button" aria-expanded="false">
          <span class="entry-summary-main"><span class="drag-mark" aria-hidden="true">⠿</span><span class="entry-summary-text">${escapeHtml(name || "Novo curso")}${status ? ` · ${escapeHtml(status)}` : ""}</span></span>
          <span class="entry-controls"><span class="entry-chevron" aria-hidden="true">⌄</span></span>
        </button>
        <button class="delete-entry" type="button" aria-label="Remover curso ou certificado">▣</button>
      </div>
      <div class="entry-body" hidden>
        <div class="entry-grid">
          <label class="entry-field entry-wide">Curso ou certificado<input data-key="name" placeholder="Ex.: Liderança em gestão de equipes" value="${escapeHtml(name)}"></label>
          <label class="entry-field">Instituição<input data-key="institution" placeholder="Nome da instituição" value="${escapeHtml(institution)}"></label>
          <label class="entry-field">Site da instituição (opcional)<input data-key="institutionWebsite" type="url" placeholder="https://instituição.com.br" value="${escapeHtml(course.institutionWebsite || "")}"><small class="entry-field-hint">A logo será buscada automaticamente com base no site.</small></label>
          <label class="entry-field">Situação<select data-key="status">
            <option value="">Selecione</option>
            ${["Concluído", "Cursando", "Incompleto", "Não informado"].map((option) => `<option ${status === option ? "selected" : ""}>${option}</option>`).join("")}
          </select></label>
        </div>
      </div>
    </article>`;
  }).join("");
}

function readEntries(type) {
  const container = type === "experience" ? experienceList : type === "education" ? educationList : courseList;
  return [...container.querySelectorAll(".wizard-entry")].map((card) => {
    const entry = {};
    for (const field of card.querySelectorAll("[data-key]")) {
      entry[field.dataset.key] = field.type === "checkbox" ? field.checked : field.value.trim();
    }
    return entry;
  });
}

function readSkills() {
  return [...skillList.querySelectorAll(".wizard-entry")].map((card) => ({
    name: card.querySelector('[data-key="name"]').value.trim(),
    level: card.querySelector('[data-key="level"]').value
  })).filter((skill) => skill.name);
}

function readCourses() {
  return [...courseList.querySelectorAll(".wizard-entry")].map((card) => {
    const name = card.querySelector('[data-key="name"]').value.trim();
    return {
      name,
      institution: card.querySelector('[data-key="institution"]').value.trim(),
      institutionWebsite: card.querySelector('[data-key="institutionWebsite"]').value.trim(),
      status: card.querySelector('[data-key="status"]').value
    };
  }).filter((course) => course.name);
}

function readFormData() {
  const fields = Object.fromEntries(new FormData(form).entries());
  const checkboxes = [...form.querySelectorAll('input[type="checkbox"][name]')];
  for (const checkbox of checkboxes) fields[checkbox.name] = checkbox.checked;
  return {
    ...data,
    ...fields,
    experience: readEntries("experience"),
    education: readEntries("education"),
    complementaryCourses: readCourses(),
    skills: readSkills(),
    template: data.template
  };
}

async function saveData() {
  data = readFormData();
  try {
    localStorage.setItem(storageKey, JSON.stringify(data));
    await saveCurrentResume();
    lastSaveError = null;
  } catch (error) {
    console.warn("Não foi possível salvar os dados do currículo neste dispositivo.", error);
    lastSaveError = error;
  }
  updateEntrySummaries();
  renderLivePreview();
  renderResumeLibrary();
  return !lastSaveError;
}

function formatMonth(value) {
  if (!value) return "";
  const [year, month] = value.split("-");
  const monthNames = ["", "janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const monthIndex = Number(month);
  return month && year && monthIndex >= 1 && monthIndex <= 12 ? `${monthNames[monthIndex]} de ${year}` : value;
}

function calculateAge(value) {
  if (!value) return "";
  const birthDate = new Date(`${value}T00:00:00`);
  if (Number.isNaN(birthDate.getTime())) return "";
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const birthdayHasPassed = today.getMonth() > birthDate.getMonth()
    || (today.getMonth() === birthDate.getMonth() && today.getDate() >= birthDate.getDate());
  if (!birthdayHasPassed) age -= 1;
  return age >= 0 ? `${age} anos` : "";
}

function getPersonalDetails() {
  const address = [data.address, [data.city, data.state, data.postalCode].filter(Boolean).join(", ")].filter(Boolean).join(" — ");
  return [
    { label: "Celular", value: data.phone },
    { label: "Telefone residencial", value: data.landline },
    { label: "E-mail", value: data.email },
    { label: "Endereço", value: address },
    { label: "Idade", value: data.showBirthDate && data.birthDate ? calculateAge(data.birthDate) : "" },
    { label: "Redes sociais", value: data.social },
    { label: "Nacionalidade", value: data.nationality },
    { label: "Gênero", value: data.gender },
    { label: "Estado civil", value: data.civilStatus }
  ].filter((item) => item.value);
}

function getCreationDate() {
  const currentResume = resumes.find((resume) => resume.id === currentResumeId);
  const createdAt = currentResume ? new Date(normalizeResumeCreatedAt(currentResume)) : null;
  return createdAt && !Number.isNaN(createdAt.getTime())
    ? createdAt.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" })
    : "";
}

function renderLivePreview() {
  const preview = document.querySelector("#resume-preview");
  if (!preview) return;
  clearTimeout(companyLogoPreviewTimer);
  const template = templateLabels[data.template] ? data.template : "classic";
  const personalDetails = getPersonalDetails();
  const skills = data.skills.map((skill) => typeof skill === "string" ? { name: skill } : skill).filter((skill) => skill.name);
  const experience = data.experience.filter((entry) => entry.role || entry.company || entry.description);
  const education = data.education.filter((entry) => entry.course || entry.institution || entry.description);
  const courses = (Array.isArray(data.complementaryCourses) ? data.complementaryCourses : [])
    .filter((course) => typeof course === "string" ? course.trim() : course?.name || course?.institution);
  const renderSection = (title, content) => content
    ? `<section class="live-resume-section"><h3 class="${title.length > 22 ? "long-title" : ""}">${title}</h3>${content}</section>`
    : "";
  const photo = data.photo ? `<img class="resume-photo" src="${escapeHtml(data.photo)}" alt="Foto de perfil">` : "";
  const usesSidebar = ["two-column", "dark-sidebar", "color-sidebar"].includes(template);
  const photoInHeader = !usesSidebar && ["color-header", "photo-header"].includes(template) && photo;
  const summarySection = renderSection(data.summaryType === "objective" ? "Objetivo" : "Resumo profissional", data.summary
    ? `<p>${escapeHtml(data.summary)}</p>`
    : '<p class="resume-placeholder">Seu resumo profissional aparecerá aqui.</p>');
  const skillsSection = renderSection("Habilidades", skills.length
    ? `<ul class="resume-skills-list">${skills.map((skill) => `<li>${escapeHtml(skill.name)}${skill.level ? ` <span>| ${escapeHtml(skill.level)}</span>` : ""}</li>`).join("")}</ul>`
    : '<p class="resume-placeholder">Adicione suas habilidades.</p>');
  const experienceSection = renderSection("Experiência", experience.length ? experience.map((entry) => {
    const period = [formatMonth(entry.startDate), entry.current ? "Atual" : formatMonth(entry.endDate)].filter(Boolean).join(" – ");
    const company = entry.company || "";
    const logoUrl = getCompanyLogoUrl(entry);
    const companyLogo = company ? `<span class="company-logo" aria-hidden="true"><span>${escapeHtml(getCompanyInitials(company))}</span>${logoUrl ? `<img data-src="${escapeHtml(logoUrl)}" alt="" loading="lazy">` : ""}</span>` : "";
    return `<article class="resume-preview-entry">
      <div class="resume-entry-title"><div class="resume-entry-brand">${companyLogo}<div class="resume-entry-brand-copy"><strong>${escapeHtml(company || entry.role)}</strong>${entry.role && company ? `<p class="resume-entry-subtitle experience-role">${escapeHtml(entry.role)}</p>` : ""}</div></div>${period ? `<span>${escapeHtml(period)}</span>` : ""}</div>
      ${entry.description ? `<p>${escapeHtml(entry.description)}</p>` : ""}
    </article>`;
  }).join("") : '<p class="resume-placeholder">Suas experiências aparecerão aqui.</p>');
  const educationSection = renderSection("Educação", education.length ? education.map((entry) => {
    const period = [formatMonth(entry.startDate), formatMonth(entry.endDate)].filter(Boolean).join(" – ");
    return `<article class="resume-preview-entry">
      <div class="resume-entry-title"><strong>${escapeHtml(entry.course || entry.institution)}</strong>${period ? `<span>${escapeHtml(period)}</span>` : ""}</div>
      ${entry.institution && entry.course ? `<p class="resume-entry-subtitle">${escapeHtml(entry.institution)}${entry.status ? ` · ${escapeHtml(entry.status)}` : ""}</p>` : ""}
      ${entry.description ? `<p>${escapeHtml(entry.description)}</p>` : ""}
    </article>`;
  }).join("") : '<p class="resume-placeholder">Sua formação aparecerá aqui.</p>');
  const extraSections = [
    data.complementaryActivities ? renderSection("Atividades complementares", `<p>${escapeHtml(data.complementaryActivities)}</p>`) : "",
    courses.length ? renderSection("Qualificações e cursos complementares", `<ul class="resume-course-list">${courses.map((course) => {
      const name = typeof course === "string" ? course : course.name;
      const institution = typeof course === "string" ? "" : course.institution;
      const institutionWebsite = typeof course === "string" ? "" : course.institutionWebsite;
      const status = typeof course === "string" ? "" : course.status;
      const institutionLogoUrl = getInstitutionLogoUrl(course);
      const institutionLogo = institution ? `<span class="company-logo" aria-hidden="true"><span>${escapeHtml(getCompanyInitials(institution))}</span>${institutionLogoUrl ? `<img data-src="${escapeHtml(institutionLogoUrl)}" alt="" loading="lazy">` : ""}</span>` : "";
      return `<li>
        ${institutionLogo}${institution ? `<strong>${escapeHtml(institution)}</strong> ` : ""}${name ? `<span class="resume-course-name">${escapeHtml(name)}</span>` : ""}${status ? ` <span class="resume-course-status">- ${escapeHtml(status)}</span>` : ""}
      </li>`;
    }).join("")}</ul>`) : ""
  ].join("");
  const meta = personalDetails.length ? `<div class="resume-meta">${personalDetails.map(({ label, value }) => `<p class="resume-meta-row"><strong>${escapeHtml(label)}:</strong><span>${escapeHtml(value)}</span></p>`).join("")}</div>` : "";
  const creationDate = getCreationDate();
  const heading = `<header class="live-resume-header${photoInHeader ? " has-photo" : ""}">
    ${creationDate ? `<span class="resume-created-date">Criado em: ${escapeHtml(creationDate)}</span>` : ""}
    ${photoInHeader ? photo : ""}
    <div class="resume-heading-text">
      <h2>${escapeHtml(data.name || "Seu nome completo")}</h2>
      ${data.title ? `<p>${escapeHtml(data.title)}</p>` : ""}
    </div>
  </header>`;

  preview.className = `live-resume template-${template}`;
  document.querySelector("#preview-template-label").textContent = templateLabels[template];
  if (usesSidebar) {
    preview.innerHTML = `<aside class="resume-sidebar">${photo}${meta}${skillsSection}</aside>
      <div class="resume-main">${heading}<main class="live-resume-content">${summarySection}${experienceSection}${educationSection}${extraSections}</main></div>`;
  } else {
    preview.innerHTML = `${photoInHeader ? "" : photo}${heading}${meta}<main class="live-resume-content">
      ${summarySection}${usesSidebar ? "" : skillsSection}${experienceSection}${educationSection}${extraSections}
    </main>`;
  }
  for (const image of preview.querySelectorAll(".company-logo img")) {
    image.addEventListener("error", () => { image.hidden = true; }, { once: true });
  }
  companyLogoPreviewTimer = setTimeout(() => {
    for (const image of preview.querySelectorAll(".company-logo img")) image.src = image.dataset.src;
  }, 300);
}

function normalizeCompanyName(company) {
  return String(company || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function getCompanyInitials(company) {
  return String(company || "").trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((word) => word[0]).join("").slice(0, 2).toLocaleUpperCase("pt-BR");
}

function getCompanyLogoUrl(entry) {
  const companyWebsite = String(entry.companyWebsite || "").trim();
  let domain = "";
  if (companyWebsite) {
    try {
      const website = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(companyWebsite) ? companyWebsite : `https://${companyWebsite}`);
      if (website.protocol === "https:" || website.protocol === "http:") {
        domain = website.hostname.toLowerCase().replace(/^www\./, "");
      }
    } catch (error) {
      domain = "";
    }
  }
  domain = domain || companyLogoDomains.get(normalizeCompanyName(entry.company)) || "";
  return domain
    ? `https://unavatar.io/${domain}?fallback=false`
    : "";
}

function getInstitutionLogoUrl(course) {
  const institutionWebsite = String(course.institutionWebsite || "").trim();
  let domain = "";
  if (institutionWebsite) {
    try {
      const website = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(institutionWebsite) ? institutionWebsite : `https://${institutionWebsite}`);
      if (website.protocol === "https:" || website.protocol === "http:") {
        domain = website.hostname.toLowerCase().replace(/^www\./, "");
      }
    } catch (error) {
      domain = "";
    }
  }
  domain = domain || companyLogoDomains.get(normalizeCompanyName(course.institution)) || "";
  return domain
    ? `https://unavatar.io/${domain}?fallback=false`
    : "";
}

async function loadCompanyLogoImages(experience) {
  const logoUrls = [...new Set(experience.map(getCompanyLogoUrl).filter(Boolean))];
  const logoImages = {};
  await Promise.all(logoUrls.map(async (url) => {
    let objectUrl = "";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(url, { mode: "cors", signal: controller.signal });
      if (!response.ok) throw new Error(`O serviço de ícones respondeu com HTTP ${response.status}.`);
      objectUrl = URL.createObjectURL(await response.blob());
      const image = new Image();
      image.src = objectUrl;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 128;
      canvas.height = 128;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Não foi possível preparar a imagem da empresa para o PDF.");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      logoImages[url] = canvas.toDataURL("image/jpeg", 0.9);
    } catch (error) {
      console.warn("Não foi possível carregar o logotipo da empresa; o currículo usará as iniciais.", error);
    } finally {
      clearTimeout(timeout);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }));
  return logoImages;
}

async function loadInstitutionLogoImages(courses) {
  const logoUrls = [...new Set(courses.map(getInstitutionLogoUrl).filter(Boolean))];
  const logoImages = {};
  await Promise.all(logoUrls.map(async (url) => {
    let objectUrl = "";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(url, { mode: "cors", signal: controller.signal });
      if (!response.ok) throw new Error(`O serviço de ícones respondeu com HTTP ${response.status}.`);
      objectUrl = URL.createObjectURL(await response.blob());
      const image = new Image();
      image.src = objectUrl;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 128;
      canvas.height = 128;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Não foi possível preparar a imagem da instituição para o PDF.");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      logoImages[url] = canvas.toDataURL("image/jpeg", 0.9);
    } catch (error) {
      console.warn("Não foi possível carregar o logotipo da instituição; o currículo usará as iniciais.", error);
    } finally {
      clearTimeout(timeout);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }));
  return logoImages;
}

function updateEntrySummaries() {
  for (const [type, container] of [["experience", experienceList], ["education", educationList]]) {
    [...container.querySelectorAll(".wizard-entry")].forEach((card, index) => {
      const entry = readEntries(type)[index] || {};
      const heading = type === "experience" ? entry.role || entry.company || "Nova experiência" : entry.course || entry.institution || "Nova formação";
      const date = entry.current ? "Atual" : entry.startDate || entry.endDate
        ? [formatMonth(entry.startDate), entry.current ? "Atual" : formatMonth(entry.endDate)].filter(Boolean).join(" – ")
        : "";
      card.querySelector(".entry-summary-text").textContent = [heading, date].filter(Boolean).join(" · ");
    });
  }
  [...skillList.querySelectorAll(".wizard-entry")].forEach((card) => {
    card.querySelector(".entry-summary-text").textContent = card.querySelector('[data-key="name"]').value || "Nova habilidade";
  });
  [...courseList.querySelectorAll(".wizard-entry")].forEach((card) => {
    const name = card.querySelector('[data-key="name"]').value || "Novo curso";
    const status = card.querySelector('[data-key="status"]').value;
    card.querySelector(".entry-summary-text").textContent = [name, status].filter(Boolean).join(" · ");
  });
}

function setFormValues() {
  for (const [name, value] of Object.entries(data)) {
    const control = form.elements.namedItem(name);
    if (!control) continue;
    if (control.type === "checkbox") control.checked = Boolean(value);
    else if (typeof value === "string" && control.type !== "radio") control.value = value;
  }
  const summaryType = form.querySelector(`[name="summaryType"][value="${data.summaryType || "professional"}"]`);
  if (summaryType) summaryType.checked = true;
  renderEntries("experience");
  renderEntries("education");
  renderCourses();
  renderSkills();
  selectTemplate(data.template || "classic");
  for (const card of document.querySelectorAll("[data-extra-field]")) {
    card.hidden = card.dataset.extraField !== "address" && !data[card.dataset.extraField];
  }
  if (data.photo) {
    const image = document.querySelector("#photo-preview");
    image.src = data.photo;
    image.hidden = false;
    removePhotoButton.hidden = false;
  } else {
    const image = document.querySelector("#photo-preview");
    image.removeAttribute("src");
    image.hidden = true;
    removePhotoButton.hidden = true;
  }
  photoInput.value = "";
}

function createBlankResumeData() {
  return {
    ...initialData,
    name: "",
    title: "",
    email: "",
    phone: "",
    location: "",
    summary: "",
    skills: [],
    template: "classic",
    experience: [],
    education: [],
    complementaryActivities: "",
    complementaryCourses: [],
    birthDate: "",
    showBirthDate: false,
    photo: "",
    summaryType: "professional",
    social: "",
    nationality: "",
    gender: "",
    landline: "",
    civilStatus: "",
    address: "",
    city: "",
    state: "",
    postalCode: ""
  };
}

async function trashResume(resumeId) {
  if (!window.confirm("Deseja excluir este currículo e enviá-lo para a lixeira?")) return;
  if (currentResumeId && !(await saveData())) return;
  const index = resumes.findIndex((resume) => resume.id === resumeId);
  if (index === -1) return;
  const [resume] = resumes.splice(index, 1);
  trash.unshift({ ...resume, deletedAt: new Date().toISOString() });

  if (currentResumeId === resumeId) {
    const nextResume = resumes[0] || null;
    currentResumeId = nextResume?.id || null;
    data = nextResume ? normalizeResumeData(nextResume.data) : createBlankResumeData();
    setFormValues();
    renderLivePreview();
    showStep(0);
    localStorage.setItem(storageKey, JSON.stringify(data));
  }

  try {
    await persistResumeLibrary();
  } catch (error) {
    resumeLibraryError.hidden = false;
    resumeLibraryError.textContent = "Não foi possível atualizar a lixeira. Tente novamente.";
    return;
  }
  renderResumeLibrary();
}

async function restoreResume(resumeId) {
  const index = trash.findIndex((resume) => resume.id === resumeId);
  if (index === -1) return;
  const [resume] = trash.splice(index, 1);
  delete resume.deletedAt;
  resume.updatedAt = new Date().toISOString();
  resumes.unshift(resume);
  try {
    await persistResumeLibrary();
  } catch (error) {
    resumeLibraryError.hidden = false;
    resumeLibraryError.textContent = "Não foi possível restaurar o currículo. Tente novamente.";
    return;
  }
  libraryView = "active";
  renderResumeLibrary();
}

async function permanentlyDeleteResume(resumeId) {
  if (!window.confirm("Excluir definitivamente este currículo da lixeira? Esta ação não pode ser desfeita.")) return;
  trash = trash.filter((resume) => resume.id !== resumeId);
  try {
    await persistResumeLibrary();
  } catch (error) {
    resumeLibraryError.hidden = false;
    resumeLibraryError.textContent = "Não foi possível excluir o currículo definitivamente.";
    return;
  }
  renderResumeLibrary();
}

async function emptyTrash() {
  if (!trash.length || !window.confirm("Excluir definitivamente todos os currículos da lixeira? Esta ação não pode ser desfeita.")) return;
  trash = [];
  try {
    await persistResumeLibrary();
  } catch (error) {
    resumeLibraryError.hidden = false;
    resumeLibraryError.textContent = "Não foi possível limpar a lixeira.";
    return;
  }
  renderResumeLibrary();
}

async function openResumeForEditing(resumeId) {
  if (currentResumeId && !(await saveData())) return;
  const resume = resumes.find((item) => item.id === resumeId);
  if (!resume) {
    console.error("O currículo selecionado não foi encontrado na biblioteca.");
    resumeLibraryError.hidden = false;
    resumeLibraryError.textContent = "Este currículo não foi encontrado. Atualize a biblioteca e tente novamente.";
    return;
  }
  currentResumeId = resume.id;
  data = normalizeResumeData(resume.data);
  setFormValues();
  renderLivePreview();
  showStep(0);
  libraryDialog.close();
  saveData();
}

async function startNewResume() {
  if (currentResumeId && !(await saveData())) return;
  const resume = {
    id: createResumeId(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    data: createBlankResumeData()
  };
  resumes.unshift(resume);
  currentResumeId = resume.id;
  data = resume.data;
  setFormValues();
  renderLivePreview();
  showStep(0);
  libraryDialog.close();
  saveData();
}

function selectTemplate(template) {
  data.template = templateLabels[template] ? template : "classic";
  document.querySelectorAll(".template-option").forEach((button) => {
    const selected = button.dataset.template === data.template;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function showStep(index) {
  activeStep = Math.max(0, Math.min(steps.length - 1, index));
  steps.forEach((step, stepIndex) => {
    step.hidden = stepIndex !== activeStep;
    step.classList.toggle("active", stepIndex === activeStep);
  });
  stepLinks.forEach((link, stepIndex) => {
    link.classList.toggle("active", stepIndex === activeStep);
    link.classList.toggle("complete", stepIndex < activeStep);
    if (stepIndex === activeStep) link.setAttribute("aria-current", "step");
    else link.removeAttribute("aria-current");
  });
  document.querySelector("#previous-step").hidden = activeStep === 0;
  document.querySelector("#next-step").hidden = activeStep === steps.length - 1;
  document.querySelector("#finish-step").hidden = activeStep !== steps.length - 1;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function updateSkillCount() {
  data.skills = readSkills();
  saveData();
}

form.addEventListener("input", () => {
  saveData();
});
form.addEventListener("change", saveData);

const mapsStatus = document.querySelector("#maps-status");
const currentLocationButton = document.querySelector("#use-current-location");
const googleMapsFallback = document.querySelector("#open-location-in-maps");
let reverseGeocodeRequestId = 0;
let reverseGeocodeController = null;

function setMapsStatus(message, isError = false) {
  mapsStatus.textContent = message;
  mapsStatus.classList.toggle("maps-error", isError);
  googleMapsFallback.hidden = true;
}

function fillAddressFromPhoton(feature) {
  const properties = feature.properties || {};
  const street = properties.street || properties.name || "";
  const number = properties.housenumber || "";
  const city = properties.city || properties.town || properties.village || properties.municipality || properties.locality || "";
  const values = {
    address: [street, number].filter(Boolean).join(", "),
    city,
    state: properties.state || "",
    postalCode: properties.postcode || ""
  };
  if (!values.address) values.address = properties.name || "";
  for (const [name, value] of Object.entries(values)) {
    form.elements.namedItem(name).value = value;
  }
  saveData();
  setMapsStatus("Campos preenchidos. Confira o endereço e ajuste número ou complemento, se necessário.");
}

function reverseGeocodeAddress(latitude, longitude) {
  const requestId = ++reverseGeocodeRequestId;
  if (reverseGeocodeController) reverseGeocodeController.abort();
  reverseGeocodeController = new AbortController();
  setMapsStatus("Localizando o endereço...");
  const params = new URLSearchParams({ lat: String(latitude), lon: String(longitude) });
  fetch(`https://photon.komoot.io/reverse?${params}`, { signal: reverseGeocodeController.signal }).then((response) => {
    if (!response.ok) throw new Error(`O serviço de localização respondeu com erro ${response.status}.`);
    return response.json();
  }).then((result) => {
    if (requestId !== reverseGeocodeRequestId) return;
    const feature = result.features?.[0];
    if (!feature) {
      setMapsStatus("Endereço não encontrado. Você pode preencher os campos manualmente.", true);
      googleMapsFallback.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`;
      googleMapsFallback.hidden = false;
      return;
    }
    fillAddressFromPhoton(feature);
  }).catch((error) => {
    if (error.name === "AbortError") return;
    if (requestId === reverseGeocodeRequestId) {
      console.error("Não foi possível converter as coordenadas em endereço.", error);
      setMapsStatus("Endereço não encontrado. Você pode preencher os campos manualmente.", true);
      googleMapsFallback.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`;
      googleMapsFallback.hidden = false;
    }
  });
}

currentLocationButton.addEventListener("click", () => {
  if (!navigator.geolocation) {
    setMapsStatus("A localização atual não está disponível neste navegador. Você pode preencher o endereço manualmente.", true);
    return;
  }
  currentLocationButton.disabled = true;
  setMapsStatus("Obtendo sua localização...");
  navigator.geolocation.getCurrentPosition((position) => {
    const { latitude, longitude } = position.coords;
    reverseGeocodeAddress(latitude, longitude);
    currentLocationButton.disabled = false;
  }, (error) => {
    const message = error.code === error.PERMISSION_DENIED
      ? "Permissão de localização negada. Permita o acesso e tente novamente, ou preencha manualmente."
      : error.code === error.TIMEOUT
        ? "A localização demorou demais. Tente novamente ou preencha manualmente."
        : "Não foi possível obter sua localização. Você pode preencher manualmente.";
    setMapsStatus(message, true);
    currentLocationButton.disabled = false;
  }, { enableHighAccuracy: true, timeout: 15000 });
});

document.querySelectorAll("[data-goto-step]").forEach((button) => {
  button.addEventListener("click", () => showStep(Number(button.dataset.gotoStep)));
});
document.querySelector("#open-resume-library").addEventListener("click", async () => {
  if (currentResumeId) await saveData();
  renderResumeLibrary();
  libraryDialog.showModal();
});
document.querySelector("#close-resume-library").addEventListener("click", () => libraryDialog.close());
document.querySelectorAll("[data-library-view]").forEach((tab) => {
  tab.addEventListener("click", () => {
    libraryView = tab.dataset.libraryView;
    renderResumeLibrary();
  });
});
resumeLibraryList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-open-resume]");
  if (button) openResumeForEditing(button.dataset.openResume);
  const trashButton = event.target.closest("[data-trash-resume]");
  if (trashButton) trashResume(trashButton.dataset.trashResume);
  const restoreButton = event.target.closest("[data-restore-resume]");
  if (restoreButton) restoreResume(restoreButton.dataset.restoreResume);
  const deleteButton = event.target.closest("[data-delete-resume]");
  if (deleteButton) permanentlyDeleteResume(deleteButton.dataset.deleteResume);
  if (event.target.closest("[data-empty-trash]")) emptyTrash();
});
newResumeButton.addEventListener("click", startNewResume);
document.querySelector("#next-step").addEventListener("click", () => {
  if (activeStep === 0 && !form.reportValidity()) return;
  showStep(activeStep + 1);
});
document.querySelector("#previous-step").addEventListener("click", () => showStep(activeStep - 1));
document.querySelector("#finish-step").addEventListener("click", () => document.querySelector("#download-button").click());

document.querySelector(".template-picker").addEventListener("click", (event) => {
  const button = event.target.closest("[data-template]");
  if (!button) return;
  selectTemplate(button.dataset.template);
  saveData();
});

document.querySelectorAll("[data-add]").forEach((button) => {
  button.addEventListener("click", () => {
    const type = button.dataset.add;
    if (type === "course") {
      data.complementaryCourses = readCourses();
      data.complementaryCourses.push({ name: "", institution: "", status: "" });
      renderCourses();
      const newCourse = courseList.lastElementChild;
      newCourse.querySelector(".entry-summary").setAttribute("aria-expanded", "true");
      newCourse.querySelector(".entry-body").hidden = false;
      newCourse.querySelector(".entry-chevron").textContent = "⌃";
      newCourse.querySelector('[data-key="name"]').focus();
    } else if (type === "skill") {
      data.skills = readSkills();
      data.skills.push({ name: "", level: "" });
      renderSkills();
      const newSkill = skillList.lastElementChild;
      newSkill.querySelector(".entry-summary").setAttribute("aria-expanded", "true");
      newSkill.querySelector(".entry-body").hidden = false;
      newSkill.querySelector(".entry-chevron").textContent = "⌃";
      newSkill.querySelector('[data-key="name"]').focus();
    } else {
      data[type] = readEntries(type);
      data[type].push({});
      renderEntries(type);
      const lastCard = (type === "experience" ? experienceList : educationList).lastElementChild;
      lastCard.querySelector("input").focus();
    }
    saveData();
  });
});

function handleEntryClick(container, type) {
  container.addEventListener("click", (event) => {
    const deleteButton = event.target.closest(".delete-entry");
    if (deleteButton) {
      const card = deleteButton.closest(".wizard-entry");
      if (type === "course") {
        data.complementaryCourses = readCourses();
        data.complementaryCourses.splice(Number(card.dataset.courseIndex), 1);
        renderCourses();
      } else if (type === "skill") {
        data.skills = readSkills();
        data.skills.splice(Number(card.dataset.skillIndex), 1);
        renderSkills();
      } else {
        data[type] = readEntries(type);
        data[type].splice(Number(card.dataset.entryIndex), 1);
        renderEntries(type);
      }
      saveData();
      return;
    }
    const summary = event.target.closest(".entry-summary");
    if (!summary) return;
    const body = summary.closest(".entry-header").nextElementSibling;
    const expanded = summary.getAttribute("aria-expanded") === "true";
    summary.setAttribute("aria-expanded", String(!expanded));
    body.hidden = expanded;
    summary.querySelector(".entry-chevron").textContent = expanded ? "⌄" : "⌃";
  });
  container.addEventListener("input", saveData);
  container.addEventListener("change", saveData);
}

handleEntryClick(experienceList, "experience");
handleEntryClick(educationList, "education");
handleEntryClick(courseList, "course");
handleEntryClick(skillList, "skill");

document.querySelector(".chip-row").addEventListener("click", (event) => {
  const button = event.target.closest("[data-show-field]");
  if (!button) return;
  const card = document.querySelector(`[data-extra-field="${button.dataset.showField}"]`);
  card.hidden = false;
  const input = card.querySelector("input, select");
  if (input) input.focus();
});

document.querySelector(".additional-grid").addEventListener("click", (event) => {
  const button = event.target.closest("[data-hide-field]");
  if (!button) return;
  const field = button.dataset.hideField;
  const card = document.querySelector(`[data-extra-field="${field}"]`);
  card.hidden = true;
  const control = card.querySelector("input, select");
  if (control) control.value = "";
  saveData();
});

photoInput.addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.addEventListener("load", () => {
    const image = new Image();
    image.addEventListener("load", () => {
      const canvas = document.createElement("canvas");
      canvas.width = 300;
      canvas.height = 300;
      const context = canvas.getContext("2d");
      const size = Math.min(image.naturalWidth, image.naturalHeight);
      context.drawImage(image, (image.naturalWidth - size) / 2, (image.naturalHeight - size) / 2, size, size, 0, 0, 300, 300);
      data.photo = canvas.toDataURL("image/jpeg", 0.78);
      const preview = document.querySelector("#photo-preview");
      preview.src = data.photo;
      preview.hidden = false;
      removePhotoButton.hidden = false;
      saveData();
    });
    image.src = reader.result;
  });
  reader.readAsDataURL(file);
});

removePhotoButton.addEventListener("click", () => {
  data.photo = "";
  photoInput.value = "";
  const preview = document.querySelector("#photo-preview");
  preview.removeAttribute("src");
  preview.hidden = true;
  removePhotoButton.hidden = true;
  saveData();
});



function createPdf(companyLogoImages = {}, layoutScale = 1) {
  const width = 595.28;
  const height = 841.89;
  const margin = 48;
  const sidebarTemplates = ["two-column", "dark-sidebar", "color-sidebar"];
  const usesSidebar = sidebarTemplates.includes(data.template);
  const sidebarWidth = 165;
  let contentX = usesSidebar ? sidebarWidth + 32 : margin;
  let contentWidth = width - contentX - margin;
  const pages = [[]];
  let page = pages[0];
  const companyLogoResourceNames = new Map(Object.keys(companyLogoImages)
    .map((url, index) => [url, `CompanyLogo${index}`]));
  let y = height - 52 * layoutScale;
  const palettes = {
    classic: { ink: [0.20, 0.22, 0.28], muted: [0.43, 0.46, 0.52], accent: [0.39, 0.36, 0.80], pale: [0.95, 0.94, 0.99], sidebar: [0.95, 0.96, 0.98] },
    modern: { ink: [0.20, 0.22, 0.37], muted: [0.39, 0.42, 0.51], accent: [0.31, 0.33, 0.52], pale: [0.92, 0.93, 0.96], sidebar: [0.92, 0.93, 0.96] },
    minimal: { ink: [0.17, 0.18, 0.21], muted: [0.41, 0.43, 0.48], accent: [0.25, 0.27, 0.31], pale: [0.94, 0.94, 0.94], sidebar: [0.94, 0.94, 0.94] },
    "two-column": { ink: [0.18, 0.25, 0.34], muted: [0.37, 0.43, 0.50], accent: [0.25, 0.42, 0.60], pale: [0.90, 0.93, 0.96], sidebar: [0.90, 0.93, 0.96] },
    "dark-sidebar": { ink: [0.16, 0.20, 0.28], muted: [0.39, 0.43, 0.50], accent: [0.47, 0.57, 0.75], pale: [0.91, 0.93, 0.96], sidebar: [0.16, 0.21, 0.30] },
    "color-sidebar": { ink: [0.16, 0.27, 0.25], muted: [0.36, 0.44, 0.41], accent: [0.20, 0.48, 0.41], pale: [0.88, 0.94, 0.91], sidebar: [0.88, 0.94, 0.91] },
    "color-header": { ink: [0.25, 0.24, 0.23], muted: [0.43, 0.41, 0.40], accent: [0.66, 0.31, 0.27], pale: [0.97, 0.92, 0.90], sidebar: [0.97, 0.92, 0.90] },
    "photo-header": { ink: [0.18, 0.28, 0.36], muted: [0.37, 0.44, 0.49], accent: [0.25, 0.43, 0.56], pale: [0.90, 0.94, 0.96], sidebar: [0.90, 0.94, 0.96] },
    timeline: { ink: [0.22, 0.28, 0.39], muted: [0.40, 0.44, 0.50], accent: [0.34, 0.43, 0.62], pale: [0.91, 0.93, 0.97], sidebar: [0.91, 0.93, 0.97] }
  };
  const colors = palettes[data.template] || palettes.classic;
  const darkSidebar = data.template === "dark-sidebar";
  const number = (value) => Number(value.toFixed(2)).toString();
  const color = (values) => values.map(number).join(" ");
  const pdfText = (value) => {
    const specialChars = { "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f };
    const bytes = [];
    for (const character of String(value ?? "")) {
      const code = character.codePointAt(0);
      if (code <= 0xff) bytes.push(code);
      else if (specialChars[character] !== undefined) bytes.push(specialChars[character]);
      else bytes.push(63);
    }
    return bytes.map((byte) => {
      if (byte === 40 || byte === 41 || byte === 92) return `\\${String.fromCharCode(byte)}`;
      if (byte < 32 || byte > 126) return `\\${byte.toString(8).padStart(3, "0")}`;
      return String.fromCharCode(byte);
    }).join("");
  };
  const addText = (text, x, baseline, size, font, fill) => page.push(`BT /${font} ${number(size * layoutScale)} Tf ${color(fill)} rg 1 0 0 1 ${number(x)} ${number(baseline)} Tm (${pdfText(text)}) Tj ET`);
  const addCenteredText = (text, baseline, size, font, fill) => {
    const textWidth = String(text).length * size * layoutScale * 0.52;
    addText(text, (width - textWidth) / 2, baseline, size, font, fill);
  };
  const addRect = (x, bottom, rectWidth, rectHeight, fill) => page.push(`${color(fill)} rg ${number(x)} ${number(bottom)} ${number(rectWidth)} ${number(rectHeight)} re f`);
  const addRule = (x, baseline, ruleWidth, stroke) => page.push(`${color(stroke)} RG 0.6 w ${number(x)} ${number(baseline)} m ${number(x + ruleWidth)} ${number(baseline)} l S`);
  const drawPageFrame = () => {
    if (usesSidebar) addRect(0, 0, sidebarWidth, height, colors.sidebar);
    if (data.template === "modern") addRect(0, 0, 17, height, colors.ink);
    if (data.template === "color-header" && page === pages[0]) addRect(0, height - 150 * layoutScale, width, 150 * layoutScale, colors.accent);
    if (data.template === "photo-header") addRect(margin, height - 91 * layoutScale, contentWidth, 2, colors.accent);
  };
  drawPageFrame();
  const wrapText = (text, size, maxWidth) => {
    const words = String(text ?? "").trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && candidate.length * size * layoutScale * 0.52 > maxWidth) { lines.push(line); line = word; }
      else line = candidate;
    }
    if (line) lines.push(line);
    return lines;
  };
  const estimateEntryHeight = (title, subtitle, description, hasCompany = false) => {
    const timelineInset = data.template === "timeline" ? 13 : 0;
    const entryWidth = contentWidth - timelineInset;
    const logoInset = hasCompany ? 28 : 0;
    const titleLines = wrapText(title || subtitle, 9.5, entryWidth - 80 - logoInset);
    const descriptionLines = wrapText(description, 9, entryWidth - logoInset);
    return Math.max(12, titleLines.length * 12) + (subtitle && title ? 13 : 0) + descriptionLines.length * 13 + 8;
  };
  const ensureSpace = (amount) => {
    if (y - amount * layoutScale < 42 * layoutScale) {
      page = [];
      pages.push(page);
      y = height - 48 * layoutScale;
      drawPageFrame();
    }
  };
  const addSection = (title, followingSpace = 24) => {
    ensureSpace(32 + Math.min(followingSpace, height - 122));
    y -= 17 * layoutScale;
    const label = title.toLocaleUpperCase("pt-BR");
    if (data.template === "timeline") {
      addText(label, contentX, y, 9.2, "F2", colors.accent);
      addRule(contentX, y - 4, contentWidth, colors.accent);
      y -= 17 * layoutScale;
      return;
    }
    const size = 9.2;
    const labelWidth = label.length * size * layoutScale * 0.52;
    if (label.length > 22) {
      addText(label, contentX, y, size, "F1", colors.ink);
      y -= 17 * layoutScale;
      return;
    }
    const gap = 8;
    const ruleWidth = (contentWidth - labelWidth - gap * 2) / 2;
    addRule(contentX, y + 3, ruleWidth, colors.muted);
    addText(label, contentX + (contentWidth - labelWidth) / 2, y, size, "F1", colors.ink);
    addRule(contentX + contentWidth / 2 + labelWidth / 2 + gap, y + 3, ruleWidth, colors.muted);
    y -= 17 * layoutScale;
  };
  const addParagraph = (text, size = 9.5, leading = 14) => {
    const lines = wrapText(text, size, contentWidth);
    const paragraphHeight = lines.length * leading + 1;
    if (paragraphHeight <= height - 90) ensureSpace(paragraphHeight);
    else ensureSpace(leading + 1);
    for (const line of lines) {
      ensureSpace(leading + 1);
      y -= leading * layoutScale;
      addText(line, contentX, y, size, "F1", colors.muted);
    }
    y -= 3 * layoutScale;
  };
  const addSectionParagraph = (title, text, size = 9.5, leading = 14) => {
    const paragraphHeight = wrapText(text, size, contentWidth).length * leading + 4;
    const followingSpace = paragraphHeight <= height - 90
      ? paragraphHeight
      : Math.min(paragraphHeight, leading * 2 + 4);
    addSection(title, followingSpace);
    addParagraph(text, size, leading);
  };
  const addCourseList = (title, courses) => {
    addSection(title, courses.length * 28);
    const boldCharWidth = (char) => ({ "i": 0.28, "l": 0.28, "j": 0.28, "f": 0.33, "t": 0.33, "r": 0.39, "s": 0.56, "m": 0.89, "w": 0.78, "I": 0.33, "J": 0.39, "M": 0.89, "W": 0.94 }[char] || 0.61);
    for (const course of courses) {
      const name = typeof course === "string" ? course : course.name;
      const institution = typeof course === "string" ? "" : course.institution;
      const status = typeof course === "string" ? "" : course.status;
      if (!institution && !name && !status) continue;

      const institutionText = institution ? `${institution} ` : "";
      const restText = [name, status].filter(Boolean).join(" ");
      const fullLine = `${institutionText}${restText}`;
      const lineLines = wrapText(fullLine, 9, contentWidth);
      ensureSpace(lineLines.length * 12 + 10);

      for (const line of lineLines) {
        y -= 11 * layoutScale;
        let x = contentX;
        const instPart = institutionText ? (restText && line.includes(restText) ? line.substring(0, line.indexOf(restText)) : line) : "";
        const restPart = restText && line.includes(restText) ? line.substring(line.indexOf(restText)) : "";
        if (instPart) {
          addText(instPart, x, y, 9.5, "F2", colors.ink);
          x += instPart.split("").reduce((sum, ch) => sum + boldCharWidth(ch), 0) * 9.5 * layoutScale;
        }
        if (restPart) addText(restPart, x, y, 9, "F1", colors.muted);
      }
      y -= 11 * layoutScale;
    }
  };
  const addEntry = (title, subtitle, period, description, companyLogoUrl = "", company = "") => {
    const timelineInset = data.template === "timeline" ? 13 : 0;
    const entryX = contentX + timelineInset;
    const entryWidth = contentWidth - timelineInset;
    const hasCompany = Boolean(company);
    const logoInset = hasCompany ? 28 : 0;
    const titleX = entryX + logoInset;
    const titleLines = wrapText(title || subtitle, 9.5, entryWidth - 80 - logoInset);
    const descriptionLines = wrapText(description, 9, entryWidth - logoInset);
    ensureSpace(estimateEntryHeight(title, subtitle, description, hasCompany));
    const startY = y;
    if (hasCompany) {
      const logoSize = 22 * layoutScale;
      const logoY = startY - logoSize + 6 * layoutScale;
      const logoImageName = companyLogoResourceNames.get(companyLogoUrl);
      addRect(entryX, logoY, logoSize, logoSize, colors.pale);
      addText(getCompanyInitials(company), entryX + 3 * layoutScale, logoY + 7 * layoutScale, 8, "F2", colors.accent);
      if (logoImageName && companyLogoImages[companyLogoUrl]) {
        page.push(`q ${number(logoSize)} 0 0 ${number(logoSize)} ${number(entryX)} ${number(logoY)} cm /${logoImageName} Do Q`);
      }
    }
    for (const line of titleLines) { y -= 12 * layoutScale; addText(line, titleX, y, 9.5, "F2", colors.ink); }
    if (period) addText(period, Math.max(entryX, contentX + contentWidth - period.length * 4.5), y, 8, "F1", colors.muted);
    if (subtitle && title) { y -= 13 * layoutScale; addText(subtitle, titleX, y, 8.5, "F1", colors.muted); }
    if (description) {
      y -= 4 * layoutScale;
      for (const line of descriptionLines) { y -= 13 * layoutScale; addText(line, titleX, y, 9, "F1", colors.muted); }
    }
    if (data.template === "timeline") {
      page.push(`${color(colors.accent)} RG 0.8 w ${number(contentX + 3)} ${number(startY)} m ${number(contentX + 3)} ${number(y + 2)} l S`);
      page.push(`${color(colors.accent)} rg ${number(contentX)} ${number(startY - 1)} 6 6 re f`);
    }
    y -= 8 * layoutScale;
  };
  const addSkills = (skills) => {
    const gap = 28;
    const columnWidth = (contentWidth - gap) / 2;
    const rows = Math.ceil(skills.length / 2);
    for (let row = 0; row < rows; row += 1) {
      const leftLines = wrapText(skills[row], 8.8, columnWidth - 10);
      const rightLines = skills[row + rows] ? wrapText(skills[row + rows], 8.8, columnWidth - 10) : [];
      const rowHeight = Math.max(leftLines.length, rightLines.length) * 13 * layoutScale;
      ensureSpace(rowHeight + 4);
      const rowTop = y;
      leftLines.forEach((line, index) => addText(`• ${line}`, contentX, rowTop - (index + 1) * 13 * layoutScale, 8.8, "F1", colors.muted));
      rightLines.forEach((line, index) => {
        addText(`• ${line}`, contentX + columnWidth + gap, rowTop - (index + 1) * 13 * layoutScale, 8.8, "F1", colors.muted);
      });
      y = rowTop - rowHeight - 4 * layoutScale;
    }
  };

  const name = data.name.trim() || "Seu nome completo";
  const photoBytes = data.photo?.startsWith("data:image/jpeg;base64,")
    ? Uint8Array.from(atob(data.photo.slice("data:image/jpeg;base64,".length)), (character) => character.charCodeAt(0))
    : null;
  const photoSize = 62 * layoutScale;
  let photoX = (width - photoSize) / 2;
  let photoY = height - 41 * layoutScale - photoSize - 10 * layoutScale;
  if (usesSidebar) {
    photoX = (sidebarWidth - photoSize) / 2;
    photoY = height - 48 * layoutScale - photoSize;
  } else if (data.template === "color-header") {
    photoX = margin;
    photoY = height - 122 * layoutScale;
  } else if (data.template === "photo-header") {
    photoX = margin;
    photoY = height - 135 * layoutScale;
  }
  const drawPhoto = () => {
    if (photoBytes) page.push(`q ${photoSize} 0 0 ${photoSize} ${number(photoX)} ${number(photoY)} cm /Photo Do Q`);
  };
  const personalDetails = getPersonalDetails();
  const skills = data.skills.map((skill) => skill.name || skill).filter(Boolean);
  if (usesSidebar) {
    const sideTextColor = darkSidebar ? [0.96, 0.97, 0.99] : colors.ink;
    const sideLabelColor = darkSidebar ? [0.72, 0.79, 0.89] : colors.accent;
    let sidebarY = height - 48 * layoutScale;
    drawPhoto();
    if (photoBytes) sidebarY = photoY - 18 * layoutScale;
    for (const line of wrapText(name, 12, sidebarWidth - 26)) {
      addText(line, 13, sidebarY, 12, "F2", [0, 0, 0]);
      sidebarY -= 16 * layoutScale;
    }
    if (data.title) {
      sidebarY -= 2 * layoutScale;
      for (const line of wrapText(data.title, 8, sidebarWidth - 26)) {
        addText(line, 13, sidebarY, 8, "F1", sideLabelColor);
        sidebarY -= 11 * layoutScale;
      }
    }
    const addSidebarHeading = (label) => {
      sidebarY -= 13 * layoutScale;
      addText(label.toLocaleUpperCase("pt-BR"), 13, sidebarY, 7.5, "F2", sideLabelColor);
      sidebarY -= 5 * layoutScale;
      addRule(13, sidebarY, sidebarWidth - 26, sideLabelColor);
    };
    for (const { label, value } of personalDetails) {
      addSidebarHeading(label);
      for (const line of wrapText(value, 7.5, sidebarWidth - 26)) {
        sidebarY -= 10 * layoutScale;
        addText(line, 13, sidebarY, 7.5, "F1", sideTextColor);
      }
    }
    if (skills.length) {
      addSidebarHeading("Habilidades");
      for (const skill of skills) {
        for (const line of wrapText(skill, 7.5, sidebarWidth - 32)) {
          sidebarY -= 10 * layoutScale;
          addText(`• ${line}`, 15, sidebarY, 7.5, "F1", sideTextColor);
        }
      }
    }
    y = height - 60 * layoutScale;
    for (const line of wrapText(name, 22, contentWidth)) {
      addText(line, contentX, y, 22, "F2", [0, 0, 0]);
      y -= 27 * layoutScale;
    }
    if (data.title) {
      for (const line of wrapText(data.title, 10.5, contentWidth)) {
        addText(line, contentX, y, 10.5, "F2", colors.accent);
        y -= 14 * layoutScale;
      }
    }
    y -= 5 * layoutScale;
    addRule(contentX, y, contentWidth, colors.accent);
    y -= 8 * layoutScale;
  } else if (data.template === "color-header") {
    drawPhoto();
    y = height - 68 * layoutScale;
    const headingX = photoBytes ? margin + photoSize + 16 * layoutScale : margin + 10 * layoutScale;
    const headingWidth = width - headingX - margin;
    for (const line of wrapText(name, 20, headingWidth)) {
      addText(line, headingX, y, 20, "F2", [0, 0, 0]);
      y -= 25 * layoutScale;
    }
    if (data.title) {
      for (const line of wrapText(data.title, 10, headingWidth)) {
        addText(line, headingX, y, 10, "F1", [1, 0.91, 0.89]);
        y -= 14 * layoutScale;
      }
    }
    y = height - 168 * layoutScale;
  } else if (data.template === "photo-header") {
    drawPhoto();
    const headingX = photoBytes ? margin + photoSize + 16 * layoutScale : margin;
    const headingWidth = contentX + contentWidth - headingX;
    y = height - 75 * layoutScale;
    for (const line of wrapText(name, 20, headingWidth)) {
      addText(line, headingX, y, 20, "F2", [0, 0, 0]);
      y -= 25 * layoutScale;
    }
    if (data.title) {
      for (const line of wrapText(data.title, 10.5, headingWidth)) {
        addText(line, headingX, y, 10.5, "F1", colors.accent);
        y -= 14 * layoutScale;
      }
    }
    y = height - 112 * layoutScale;
  } else {
    drawPhoto();
    y = height - 41 * layoutScale;
    addRule(margin, y, contentWidth, colors.ink);
    y = photoBytes ? photoY - 18 * layoutScale : height - 70 * layoutScale;
    for (const line of wrapText(name, 22, contentWidth)) {
      addCenteredText(line, y, 22, "F2", [0, 0, 0]);
      y -= 27 * layoutScale;
    }
    if (data.title) {
      for (const line of wrapText(data.title, 10.5, contentWidth)) {
        addCenteredText(line, y, 10.5, "F2", colors.accent);
        y -= 14 * layoutScale;
      }
    }
  }
  const creationDate = getCreationDate();
  if (creationDate) {
    const creationLabel = `Criado em: ${creationDate}`;
    const creationWidth = creationLabel.length * 7 * layoutScale * 0.52;
    addText(creationLabel, width - margin - creationWidth, height - 18 * layoutScale, 7, "F1", colors.muted);
  }
  if (!usesSidebar) {
    for (const { label, value } of personalDetails) {
      const labelText = `${label}:`;
      const labelWidth = labelText.length * 8 * layoutScale * 0.52 + 6 * layoutScale;
      const valueLines = wrapText(value, 8, contentWidth - labelWidth);
      ensureSpace(valueLines.length * 11 + 3);
      y -= 11 * layoutScale;
      addText(labelText, contentX, y, 8, "F2", colors.ink);
      valueLines.forEach((line, index) => {
        if (index > 0) y -= 11 * layoutScale;
        addText(line, contentX + labelWidth, y, 8, "F1", colors.muted);
      });
      y -= 3 * layoutScale;
    }
    y -= 4 * layoutScale;
    addRule(contentX, y, contentWidth, colors.ink);
    y -= 7 * layoutScale;
  }
  if (data.summary.trim()) {
    addSectionParagraph(data.summaryType === "objective" ? "Objetivo" : "Resumo profissional", data.summary);
  }
  if (skills.length && !usesSidebar) {
    const skillRows = Math.ceil(skills.length / 2);
    const leftLines = wrapText(skills[0], 8.8, (contentWidth - 28) / 2 - 10);
    const rightLines = skills[skillRows] ? wrapText(skills[skillRows], 8.8, (contentWidth - 28) / 2 - 10) : [];
    addSection("Habilidades", Math.max(leftLines.length, rightLines.length) * 13 + 4);
    addSkills(skills);
  }
  const experience = data.experience.filter((entry) => entry.role || entry.company || entry.description);
  if (experience.length) {
    const first = experience[0];
    addSection("Experiência", estimateEntryHeight(first.company, first.role, first.description, Boolean(first.company)));
    experience.forEach((entry) => {
      const period = [formatMonth(entry.startDate), entry.current ? "Atual" : formatMonth(entry.endDate)].filter(Boolean).join(" – ") || formatMonth(entry.period);
      addEntry(entry.company || entry.role, entry.company && entry.role ? entry.role : "", period, entry.description, getCompanyLogoUrl(entry), entry.company);
    });
  }
  const education = data.education.filter((entry) => entry.course || entry.institution);
  if (education.length) {
    const first = education[0];
    addSection("Educação", estimateEntryHeight(first.course, first.institution, first.description || first.status));
    education.forEach((entry) => {
      const period = [formatMonth(entry.startDate), formatMonth(entry.endDate)].filter(Boolean).join(" – ") || formatMonth(entry.period);
      addEntry(entry.course, entry.institution, period, entry.description || entry.status);
    });
  }
  if (data.complementaryActivities?.trim()) {
    addSectionParagraph("Atividades complementares", data.complementaryActivities);
  }
  if (Array.isArray(data.complementaryCourses) && data.complementaryCourses.length) {
    addCourseList(
      "Qualificações e cursos complementares",
      data.complementaryCourses.filter((course) => typeof course === "string" ? course.trim() : course?.name)
    );
  }

  if (pages.length > 1) {
    const pageCapacity = height - 90 * layoutScale;
    const usedHeight = (pages.length - 1) * pageCapacity + height - 48 * layoutScale - y;
    const nextScale = layoutScale * Math.min(0.9, pageCapacity / usedHeight * 0.96);
    return createPdf(companyLogoImages, nextScale);
  }

  const objects = [""];
  const addObject = (value) => { objects.push(value); return objects.length - 1; };
  const catalogId = addObject("");
  const pagesId = addObject("");
  const regularFontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const boldFontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const imageId = photoBytes
    ? addObject({ prefix: `<< /Type /XObject /Subtype /Image /Width 300 /Height 300 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${photoBytes.length} >>\nstream\n`, bytes: photoBytes, suffix: "\nendstream" })
    : null;
  const companyLogoImageIds = new Map();
  for (const [url, imageData] of Object.entries(companyLogoImages)) {
    const imageBytes = Uint8Array.from(atob(imageData.slice("data:image/jpeg;base64,".length)), (character) => character.charCodeAt(0));
    const imageId = addObject({ prefix: `<< /Type /XObject /Subtype /Image /Width 128 /Height 128 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imageBytes.length} >>\nstream\n`, bytes: imageBytes, suffix: "\nendstream" });
    companyLogoImageIds.set(url, imageId);
  }
  const companyLogoResources = [...companyLogoImageIds].map(([url, imageId]) => `/${companyLogoResourceNames.get(url)} ${imageId} 0 R`).join(" ");
  const pageIds = [];
  for (const commands of pages) {
    const stream = commands.join("\n");
    const streamId = addObject(`<< /Length ${new TextEncoder().encode(stream).length} >>\nstream\n${stream}\nendstream`);
    const imageResources = [imageId ? `/Photo ${imageId} 0 R` : "", companyLogoResources].filter(Boolean).join(" ");
    const imageResource = imageResources ? ` /XObject << ${imageResources} >>` : "";
    pageIds.push(addObject(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${number(width)} ${number(height)}] /Resources << /Font << /F1 ${regularFontId} 0 R /F2 ${boldFontId} 0 R >>${imageResource} >> /Contents ${streamId} 0 R >>`));
  }
  objects[catalogId] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const encoder = new TextEncoder();
  const chunks = [encoder.encode("%PDF-1.4\n")];
  const offsets = [0];
  let pdfLength = chunks[0].length;
  for (let index = 1; index < objects.length; index += 1) {
    offsets.push(pdfLength);
    chunks.push(encoder.encode(`${index} 0 obj\n`));
    pdfLength += chunks[chunks.length - 1].length;
    const body = objects[index];
    if (typeof body === "string") {
      chunks.push(encoder.encode(body));
      pdfLength += chunks[chunks.length - 1].length;
    } else {
      const prefix = encoder.encode(body.prefix);
      const suffix = encoder.encode(body.suffix);
      chunks.push(prefix, body.bytes, suffix);
      pdfLength += prefix.length + body.bytes.length + suffix.length;
    }
    chunks.push(encoder.encode("\nendobj\n"));
    pdfLength += chunks[chunks.length - 1].length;
  }
  const xrefOffset = pdfLength;
  let xref = `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  xref += `trailer\n<< /Size ${objects.length} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  chunks.push(encoder.encode(xref));
  const pdfBytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) { pdfBytes.set(chunk, offset); offset += chunk.length; }
  return new Blob([pdfBytes], { type: "application/pdf" });
}

document.querySelector("#download-button").addEventListener("click", async () => {
  try {
    data = readFormData();
    const filename = (data.name.trim() || "curriculo").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();
    const companyLogoImages = await loadCompanyLogoImages(data.experience).catch(() => ({}));
    const institutionLogoImages = await loadInstitutionLogoImages(data.complementaryCourses || []).catch(() => ({}));
    const pdf = createPdf({ ...companyLogoImages, ...institutionLogoImages });
  const supportsFileSharing = window.matchMedia("(pointer: coarse)").matches
    && typeof navigator.share === "function"
    && typeof navigator.canShare === "function"
    && typeof File === "function";

  if (supportsFileSharing) {
    const file = new File([pdf], `${filename || "curriculo"}.pdf`, { type: "application/pdf" });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `Currículo de ${data.name.trim() || "usuário"}` });
        return;
      } catch (error) {
        if (error.name === "AbortError") return;
        console.error("Não foi possível abrir o compartilhamento do PDF; tentando baixar o arquivo.", error);
      }
    }
  }

  const url = URL.createObjectURL(pdf);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${filename || "curriculo"}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    console.error("Erro ao gerar PDF:", error);
    alert("Não foi possível gerar o PDF. Tente novamente.");
  }
});

if ("serviceWorker" in navigator
  && (window.location.protocol === "https:" || window.location.hostname === "localhost")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js")
      .catch((error) => console.error("Não foi possível ativar o modo instalável do aplicativo.", error));
  });
}

setFormValues();
renderLivePreview();
renderResumeLibrary();
showStep(0);

/* ---------- Preenchimento automático com a IA do Gemini ---------- */
const aiDialog = document.querySelector("#ai-dialog");
const aiTextInput = document.querySelector("#ai-text-input");
const aiApplyButton = document.querySelector("#ai-apply-button");
const aiError = document.querySelector("#ai-error");
const aiFileInput = document.querySelector("#ai-file-input");
const aiFileName = document.querySelector("#ai-file-name");
const aiRemoveFileButton = document.querySelector("#ai-remove-file");
let selectedAiFile = null;
const maxAiFileSize = 10 * 1024 * 1024;

function updateAiFileSelection() {
  aiFileName.textContent = selectedAiFile
    ? `${selectedAiFile.name} · ${(selectedAiFile.size / (1024 * 1024)).toFixed(1)} MB`
    : "PDF, DOCX, TXT ou imagem (até 10 MB)";
  aiRemoveFileButton.hidden = !selectedAiFile;
}

function fileExtension(file) {
  return file.name.split(".").pop().toLowerCase();
}

async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function extractDocxText(file) {
  const archive = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(archive.buffer);
  let endOffset = -1;
  const searchStart = Math.max(0, archive.length - 65557);
  for (let offset = archive.length - 22; offset >= searchStart; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) throw new Error("O arquivo Word está inválido ou não pôde ser lido.");

  const entryCount = view.getUint16(endOffset + 10, true);
  let entryOffset = view.getUint32(endOffset + 16, true);
  for (let index = 0; index < entryCount; index += 1) {
    if (view.getUint32(entryOffset, true) !== 0x02014b50) {
      throw new Error("O arquivo Word está inválido ou não pôde ser lido.");
    }
    const flags = view.getUint16(entryOffset + 8, true);
    const method = view.getUint16(entryOffset + 10, true);
    const compressedSize = view.getUint32(entryOffset + 20, true);
    const uncompressedSize = view.getUint32(entryOffset + 24, true);
    const nameLength = view.getUint16(entryOffset + 28, true);
    const extraLength = view.getUint16(entryOffset + 30, true);
    const commentLength = view.getUint16(entryOffset + 32, true);
    const localOffset = view.getUint32(entryOffset + 42, true);
    const name = new TextDecoder().decode(archive.subarray(entryOffset + 46, entryOffset + 46 + nameLength));

    if (name === "word/document.xml") {
      if (flags & 1) throw new Error("O arquivo Word está protegido por senha. Remova a proteção e tente novamente.");
      if (uncompressedSize > 15 * 1024 * 1024) throw new Error("O conteúdo do arquivo Word é grande demais para processar.");
      if (view.getUint32(localOffset, true) !== 0x04034b50) {
        throw new Error("O arquivo Word está inválido ou não pôde ser lido.");
      }
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const contentOffset = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = archive.slice(contentOffset, contentOffset + compressedSize);
      let documentBytes;
      if (method === 0) {
        documentBytes = compressed;
      } else if (method === 8 && typeof DecompressionStream !== "undefined") {
        try {
          const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
          documentBytes = new Uint8Array(await new Response(stream).arrayBuffer());
        } catch {
          throw new Error("Este navegador não consegue ler esse arquivo Word. Salve-o como PDF e tente novamente.");
        }
      } else {
        throw new Error("Este navegador não consegue ler esse arquivo Word. Salve-o como PDF e tente novamente.");
      }

      const xml = new DOMParser().parseFromString(new TextDecoder().decode(documentBytes), "application/xml");
      if (xml.querySelector("parsererror")) throw new Error("Não foi possível ler o conteúdo do arquivo Word.");
      const namespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
      return [...xml.getElementsByTagNameNS(namespace, "p")]
        .map((paragraph) => [...paragraph.getElementsByTagNameNS(namespace, "t")].map((node) => node.textContent).join(""))
        .filter(Boolean)
        .join("\n");
    }
    entryOffset += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error("Não encontrei o texto principal neste arquivo Word.");
}

async function getAiFileParts(file) {
  if (!file.size) throw new Error("O arquivo está vazio.");
  if (file.size > maxAiFileSize) throw new Error("O arquivo deve ter no máximo 10 MB.");
  const extension = fileExtension(file);
  if (extension === "pdf") {
    return [{ inlineData: { mimeType: "application/pdf", data: await fileToBase64(file) } }];
  }
  if (["png", "jpg", "jpeg", "webp"].includes(extension)) {
    const mimeType = extension === "jpg" || extension === "jpeg" ? "image/jpeg" : `image/${extension}`;
    return [{ inlineData: { mimeType, data: await fileToBase64(file) } }];
  }
  if (extension === "txt") {
    const text = (await file.text()).trim();
    if (!text) throw new Error("O arquivo de texto está vazio.");
    return [{ text: `Conteúdo do arquivo ${file.name}:\n${text}` }];
  }
  if (extension === "docx") {
    const text = (await extractDocxText(file)).trim();
    if (!text) throw new Error("Não encontrei texto no arquivo Word.");
    return [{ text: `Conteúdo do arquivo ${file.name}:\n${text}` }];
  }
  throw new Error("Formato não suportado. Escolha um arquivo PDF, DOCX, TXT, PNG, JPG ou WEBP.");
}

aiFileInput.addEventListener("change", () => {
  const file = aiFileInput.files[0];
  if (!file) return;
  const supportedExtensions = ["pdf", "docx", "txt", "png", "jpg", "jpeg", "webp"];
  if (!supportedExtensions.includes(fileExtension(file))) {
    aiError.textContent = "Formato não suportado. Escolha um arquivo PDF, DOCX, TXT, PNG, JPG ou WEBP.";
    aiError.hidden = false;
    aiFileInput.value = "";
    return;
  }
  if (file.size > maxAiFileSize) {
    aiError.textContent = "O arquivo deve ter no máximo 10 MB.";
    aiError.hidden = false;
    aiFileInput.value = "";
    return;
  }
  selectedAiFile = file;
  aiError.hidden = true;
  updateAiFileSelection();
});

aiRemoveFileButton.addEventListener("click", () => {
  selectedAiFile = null;
  aiFileInput.value = "";
  updateAiFileSelection();
});

const monthNames = {
  jan: "01", fev: "02", "mar": "03", "abr": "04", mai: "05", jun: "06",
  jul: "07", ago: "08", set: "09", "out": "10", nov: "11", dez: "12",
  janeiro: "01", fevereiro: "02", marco: "03", "abril": "04", maio: "05", junho: "06",
  julho: "07", agosto: "08", setembro: "09", outubro: "10", novembro: "11", dezembro: "12"
};

function parseMonthValue(raw) {
  if (!raw) return "";
  let text = raw.trim().toLowerCase()
    .replace(/\.$/, "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  let match = text.match(/^(\d{1,2})[/-](\d{4})$/);
  if (match) {
    const month = String(Number(match[1]));
    return `${match[2]}-${month.padStart(2, "0")}`;
  }
  match = text.match(/^(\d{4})[/-](\d{1,2})$/);
  if (match) return `${match[1]}-${String(Number(match[2])).padStart(2, "0")}`;
  match = text.match(/^([a-z]{3,})[/.-]?(\d{0,4})$/);
  if (match && monthNames[match[1]]) {
    const year = match[2] || "";
    if (year.length === 4) return `${year}-${monthNames[match[1]]}`;
    if (year.length === 2) return `${year.length ? `20${year}` : ""}-${monthNames[match[1]]}`;
  }
  match = text.match(/^(\d{4})$|^(\d{4})\s*[-–]?\s*(atual|presente)?$/);
  if (match) return match[1];
  return "";
}

function parseBirthDate(raw) {
  if (!raw) return "";
  const text = raw.trim();
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
  match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (match) return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  return "";
}

function extractEmails(text) { return text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []; }
function extractPhones(text) {
  return (text.match(/(?:\+?\d{0,2}\s?)?\(?\d{2}\)?[\s-]?\d{4,5}[\s-]?\d{4}/g) || [])
    .filter((value) => value.replace(/\D/g, "").length >= 8);
}
function extractCep(text) { return (text.match(/\d{5}[-.\s]?\d{3}/) || [""])[0].trim(); }

function normalizeSkillLabel(raw) {
  return raw.replace(/[\s:;,•·|-]+$/, "").trim();
}

/* Extrai o texto de uma seção (ex.: "Experiência:") até a próxima seção conhecida. */
function splitSections(text) {
  const sectionNames = {
    experiencia: ["experiencia", "experiências", "experiencias", "experiencia profissional", "trabalho", "historico profissional", "experiencia laboral"],
    educacao: ["formação", "formacao", "educação", "educacao", "escolaridade", "formação acadêmica", "formacao academica"],
    habilidades: ["habilidades", "competências", "competencias", "qualificações", "qualificacoes", "skills"],
    resumo: ["resumo", "objetivo", "resumo profissional", "sobre", "perfil", "sobre mim"],
    atividades: ["atividades complementares", "atividades", "voluntariado", "projetos"],
    cursos: ["cursos", "cursos complementares", "qualificações complementares", "certificações", "certificacoes", "cursos e certificações"],
    extras: ["informações adicionais", "informacoes adicionais", "dados adicionais", "outros"]
  };
  const lines = text.split(/\r?\n/);
  const sections = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const cleaned = line.trim().toLowerCase().replace(/^[\s*•·\-–—:]+/, "").replace(/[:\s]+$/, "");
    if (!cleaned) continue;
    let matchedKey = null;
    for (const [key, names] of Object.entries(sectionNames)) {
      if (names.includes(cleaned)) { matchedKey = key; break; }
    }
    if (!matchedKey && /^(experi[êe]ncia|formac|educac|habilidades|compet[êe]ncias|resumo|objetivo|cursos)/.test(cleaned) && cleaned.length < 40) {
      matchedKey = cleaned.startsWith("experi") ? "experiencia"
        : cleaned.startsWith("formac") || cleaned.startsWith("educac") ? "educacao"
        : cleaned.startsWith("habil") || cleaned.startsWith("compet") ? "habilidades"
        : cleaned.startsWith("resumo") || cleaned.startsWith("objetivo") ? "resumo"
        : cleaned.startsWith("cursos") ? "cursos" : null;
    }
    if (matchedKey) {
      sections.push({ key: matchedKey, lines: [] });
      continue;
    }
    if (sections.length) sections[sections.length - 1].lines.push(line);
    else sections.push({ key: "header", lines: [line] });
  }
  return sections;
}

/* Divide o texto de uma seção em blocos de entrada (uma vaga/formação por bloco). */
function splitEntryBlocks(lines) {
  const blocks = [];
  let current = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) { if (current.length) blocks.push(current); current = []; continue; }
    const looksLikeHeader = (
      /^[\s•·\-–—]*[\u2013\u2014]|^\d{2}\/\d{4}|^(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)/i.test(trimmed)
    ) && trimmed.length < 80 && !/[.;]$/.test(trimmed) === false;
    const isDateLine = /^\s*(\d{1,2}\/\d{2,4}|\d{4}|[a-zç]{3,}\.?\s?\d{2,4})\s*[–\-—àa-]*\s*(\d{1,2}\/\d{2,4}|\d{4}|[a-zç]{3,}\.?\s?\d{2,4}|atual|presente|momento)?\s*$/i.test(trimmed);
    if (current.length >= 2 && isDateLine) { blocks.push(current); current = [trimmed]; }
    else if (current.length >= 3 && trimmed.length < 70) { blocks.push(current); current = [trimmed]; }
    else current.push(trimmed);
  }
  if (current.length) blocks.push(current);
  return blocks.length ? blocks : (lines.filter(Boolean).length ? [lines.filter(Boolean)] : []);
}

function findDateRange(block) {
  let start = "", end = "", current = false;
  for (const line of block) {
    let match = line.match(/(\d{1,2}[/-]\d{2,4}|\d{4}|[A-Za-zçãé]{3,}\.?\s?\d{2,4})\s*(?:[-–—]|a|até|ate)\s*(\d{1,2}[/-]\d{2,4}|\d{4}|[A-Za-zçãé]{3,}\.?\s?\d{2,4}|atual|presente|momento)/i);
    if (match) {
      start = parseMonthValue(match[1]);
      const endRaw = match[2].trim().toLowerCase();
      if (/atual|presente|momento/.test(endRaw)) current = true;
      else end = parseMonthValue(endRaw);
      continue;
    }
    if (/^\s*(atual|presente|momento)\s*$/i.test(line)) { current = true; continue; }
    match = line.match(/^\s*(\d{1,2}[/-]\d{2,4}|\d{4}|[A-Za-zçãé]{3,}\.?\s?\d{2,4})\s*[-–—]?\s*(atual|presente)?\s*$/i);
    if (match && !start) {
      start = parseMonthValue(match[1]);
      if (match[2]) current = true;
    }
  }
  return { start, end, current };
}

function buildExperienceEntry(block) {
  const { start, end, current } = findDateRange(block);
  const dateLines = new Set(block.filter((line) => /^\s*(\d{1,2}[/-]\d{2,4}|\d{4}|[A-Za-zçãé]{3,}\.?\s?\d{2,4})\s*[-–—]?\s*(atual|presente)?\s*$/i.test(line)
    || /(\d{1,2}[/-]\d{2,4}|\d{4})\s*(?:[-–—]|a|até|ate)\s*/i.test(line)));
  const content = block.filter((line) => !dateLines.has(line));
  let role = "", company = "";
  const separatorMatch = content[0]?.match(/^(.+?)\s+[-–—@]\s+(.+)$/);
  if (separatorMatch) {
    const first = separatorMatch[1].trim();
    const second = separatorMatch[2].trim();
    if (/[Cc]argo|[Ff]unção/.test(first) || first.length < second.length) { role = first; company = second; }
    else { role = second; company = first; }
  } else if (content.length >= 2 && content[0].length < 50) {
    role = content[0].trim();
    const secondLine = content[1].trim();
    company = /^\d/.test(secondLine) ? "" : secondLine;
  } else {
    role = content[0]?.trim() || "";
  }
  const descriptionLines = content.slice(separatorMatch || content.length >= 2 && company ? 2 : 1);
  return {
    role,
    company,
    description: descriptionLines.join(" ").trim(),
    startDate: start,
    endDate: end,
    current,
    period: ""
  };
}

function buildEducationEntry(block) {
  const { start, end, current } = findDateRange(block);
  const content = block.filter((line) => !/^\s*(\d{1,2}[/-]\d{2,4}|\d{4}|[A-Za-zçãé]{3,}\.?\s?\d{2,4})\s*[-–—]?\s*(atual|presente)?\s*$/i.test(line)
    && !/(\d{1,2}[/-]\d{2,4}|\d{4})\s*(?:[-–—]|a|até|ate)\s*/i.test(line));
  let course = "", institution = "", status = "";
  const statusMatch = content.join(" ").match(/\b(completo|em andamento|incompleto|cursando|conclu[íi]do|cursando o|trancado)\b/i);
  if (statusMatch) {
    const label = statusMatch[1].toLowerCase();
    status = label === "cursando" || label === "em andamento" ? "Em andamento"
      : label === "concluído" || label === "completo" ? "Completo" : "Incompleto";
  }
  const separatorMatch = content[0]?.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (separatorMatch) {
    course = separatorMatch[1].trim();
    institution = separatorMatch[2].trim().replace(/\s*[(]?[^)]*?(completo|andamento|incompleto|cursando)[^)]*?\)?$/i, "").trim();
  } else if (content.length >= 2) {
    course = content[0].trim();
    institution = content[1].trim();
  } else {
    course = content[0]?.trim() || "";
  }
  const description = content.slice(separatorMatch ? 1 : content.length >= 2 ? 2 : 1).join(" ")
    .replace(/\b(completo|em andamento|incompleto|cursando|conclu[íi]do)\b/gi, "").trim();
  return { course, institution, status, description, startDate: start, endDate: current ? end : end, current: false, period: "" };
}

function applyAiFill(rawText) {
  const text = rawText.trim();
  if (!text) throw new Error("Cole suas informações antes de preencher.");
  const sections = splitSections(text);
  const result = { ...data };
  let filledAny = false;

  const headerText = (sections.find((section) => section.key === "header")?.lines || []).join("\n");
  const workingText = text;

  /* Nome: primeira linha de 2 a 5 palavras, sem dígitos, e-mails ou telefones */
  const headerLines = headerText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const line of headerLines) {
    if (extractEmails(line).length || extractPhones(line).length || /\d/.test(line)) continue;
    const words = line.split(/\s+/);
    if (words.length >= 2 && words.length <= 5 && !result.name) {
      result.name = line.replace(/[^\p{L}\s'’-]/gu, "").trim();
      filledAny = true;
      break;
    }
  }
  if (!result.name) {
    const match = workingText.match(/(?:nome|nome completo)\s*[:\-]\s*([^\n]+)/i);
    if (match) { result.name = match[1].trim(); filledAny = true; }
  }

  /* E-mail e telefones de todo o texto */
  const emails = extractEmails(workingText);
  if (emails.length) {
    const chosen = emails.find((email) => email.toLowerCase().includes("gmail") || email.toLowerCase().includes("hotmail") || email.toLowerCase().includes("outlook")) || emails[0];
    if (!result.email) { result.email = chosen; filledAny = true; }
    const otherEmail = emails.find((email) => email !== result.email);
    if (otherEmail && !result.social) { result.social = otherEmail; }
  }
  const phones = extractPhones(workingText);
  for (const phone of phones) {
    const digits = phone.replace(/\D/g, "");
    if (!result.phone && digits.length >= 10) { result.phone = phone.trim(); filledAny = true; }
    else if (!result.landline && digits.length >= 10) { result.landline = phone.trim(); }
  }

  /* Cargo desejado */
  const roleMatch = workingText.match(/(?:cargo|vaga|cargo desejado|área|area|objetivo)\s*(?:desejado|pretendido)?\s*[:\-]\s*([^\n]+)/i)
    || workingText.match(/(?:procura|busco|procuro|atuar como)\s+(?:uma\s+)?(?:vaga\s+de\s+)?([^\n,.;]+)/i);
  if (roleMatch) {
    result.title = roleMatch[1].replace(/["']/g, "").trim();
    filledAny = Boolean(result.title);
  }

  /* Data de nascimento */
  const birthMatch = workingText.match(/(?:nasc|nascimento|data de nascimento)\w*\s*[:\-]?\s*([^\n]+)/i);
  if (birthMatch) {
    const parsedBirth = parseBirthDate(birthMatch[1]);
    if (parsedBirth) { result.birthDate = parsedBirth; result.showBirthDate = true; filledAny = true; }
  }

  /* Endereço */
  const addressMatch = workingText.match(/(?:endere[çc]o)\s*[:\-]?\s*([^\n]+)/i);
  if (addressMatch) {
    const addressLine = addressMatch[1];
    const cep = extractCep(addressLine);
    const stateMatch = addressLine.match(/[-,\s]([A-Z]{2})\b/);
    const cityMatch = addressLine.match(/[-,]\s*([A-Za-zÀ-ÿ\s]+?)(?:\s*[-,]\s*[A-Z]{2}\b|\s*[-,]\s*CEP|(?=\s*[-,]\s*CEP)|$)/);
    result.address = addressLine.split(/[-,]/)[0].trim();
    if (cityMatch) result.city = cityMatch[1].trim();
    if (stateMatch) result.state = stateMatch[1];
    if (cep) result.postalCode = cep;
    filledAny = Boolean(addressLine.trim());
  }

  /* Seções */
  for (const section of sections) {
    const contentLines = section.lines;
    if (!contentLines.length) continue;
    if (section.key === "experiencia") {
      const entries = splitEntryBlocks(contentLines).map(buildExperienceEntry)
        .filter((entry) => entry.role || entry.company);
      if (entries.length) { result.experience = [...(result.experience || []), ...entries]; filledAny = true; }
    } else if (section.key === "educacao") {
      const entries = splitEntryBlocks(contentLines).map(buildEducationEntry)
        .filter((entry) => entry.course || entry.institution);
      if (entries.length) { result.education = [...(result.education || []), ...entries]; filledAny = true; }
    } else if (section.key === "habilidades") {
      const skills = contentLines.join(";")
        .split(/[,;•·|\n]+/)
        .map(normalizeSkillLabel)
        .filter(Boolean)
        .map((name) => ({ name, level: "" }));
      if (skills.length) {
        const existing = new Set((result.skills || []).map((skill) => skill.name.toLowerCase()));
        result.skills = [...(result.skills || []), ...skills.filter((skill) => !existing.has(skill.name.toLowerCase()))];
        filledAny = true;
      }
    } else if (section.key === "resumo") {
      const summary = contentLines.join(" ").trim();
      if (summary && !result.summary) { result.summary = summary; filledAny = true; }
    } else if (section.key === "atividades") {
      const activities = contentLines.join(" ").trim();
      if (activities && !result.complementaryActivities) { result.complementaryActivities = activities; filledAny = true; }
    } else if (section.key === "cursos") {
      const courses = contentLines.join(" ").trim();
      if (courses && !result.complementaryCourses) {
        result.complementaryCourses = courses.split(/\n|;/).map((name) => name.replace(/^[•\-]\s*/, "").trim()).filter(Boolean).map((name) => ({ name, institution: "", status: "" }));
        filledAny = true;
      }
    } else if (section.key === "extras") {
      for (const line of contentLines) {
        const extrasMatch = line.match(/^\s*([A-Za-zÀ-ÿ\s]+?)\s*[:\-]\s*(.+)$/);
        if (!extrasMatch) continue;
        const label = extrasMatch[1].trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const value = extrasMatch[2].trim();
        if (!value) continue;
        if (label.startsWith("estado civil") && !result.civilStatus) result.civilStatus = value;
        else if (label.startsWith("nacionalidade") && !result.nationality) result.nationality = value;
        else if (label.startsWith("genero") && !result.gender) result.gender = value;
        else if (label.startsWith("redes") || label.startsWith("linkedin") || label.startsWith("github") || label.startsWith("site")) {
          if (!result.social) result.social = value;
        }
      }
    }
  }

  /* Sem seções identificadas: tenta resumo em bloco único */
  if (!filledAny) {
    const summary = headerText.trim();
    if (summary) { result.summary = summary; filledAny = true; }
  }

  if (!filledAny) throw new Error("Não foi possível identificar informações no texto. Verifique o que você colou e tente novamente.");
  return result;
}

function showAiDialog() {
  aiError.hidden = true;
  aiLauncher.hidden = true;
  if (!aiDialog.open) aiDialog.showModal();
  updateAiConnectState();
}

let chatHistory = [];
let aiPaused = false;
let aiRequestInProgress = false;
let activeAiRequestController = null;
let pausedAiTurn = null;

const aiPauseButton = document.querySelector("#ai-pause-button");
const aiPauseStatus = document.querySelector("#ai-pause-status");
const aiLauncher = document.querySelector("#restore-ai-dialog");

function updateAiLauncher() {
  aiLauncher.textContent = aiPaused
    ? "Ⅱ IA pausada · Abrir"
    : aiRequestInProgress ? "✦ IA respondendo · Abrir" : "✦ Abrir conversa com IA";
}

function updateAiControlState() {
  const disabled = aiPaused || aiRequestInProgress;
  aiApplyButton.disabled = disabled;
  aiTextInput.disabled = disabled;
  aiFileInput.disabled = disabled;
  aiRemoveFileButton.disabled = disabled;
  aiPauseButton.disabled = aiPaused && aiRequestInProgress;
  aiPauseButton.textContent = aiPaused ? "▶ Retomar IA" : "Ⅱ Pausar IA";
  updateAiLauncher();
}

function minimizeAiDialog() {
  if (aiDialog.open) aiDialog.close();
  aiLauncher.hidden = false;
  updateAiLauncher();
  aiLauncher.focus();
}

aiDialog.addEventListener("close", () => {
  if (!aiDialog.open) aiLauncher.hidden = false;
  updateAiLauncher();
});
aiDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  minimizeAiDialog();
});
document.querySelector("#minimize-ai-dialog").addEventListener("click", minimizeAiDialog);
aiLauncher.addEventListener("click", showAiDialog);

function renderChatLog() {
  const log = document.querySelector("#ai-chat-log");
  if (!log) return;
  log.innerHTML = chatHistory.map((entry) => `
    <div class="ai-chat-message ${entry.role === "user" ? "from-user" : "from-model"}">
      <span class="ai-chat-bubble">${escapeHtml(entry.text).replace(/\n/g, "<br>")}</span>
    </div>`).join("");
  log.scrollTop = log.scrollHeight;
}

function readGeminiKey() {
  try { return localStorage.getItem("meu-curriculo-gemini-key-v1") || ""; }
  catch (error) { return ""; }
}

function saveGeminiKey(key) {
  localStorage.setItem("meu-curriculo-gemini-key-v1", key.trim());
}

function updateAiConnectState() {
  const connectPanel = document.querySelector("#ai-connect-panel");
  const fillPanel = document.querySelector("#ai-fill-panel");
  const status = document.querySelector("#ai-status");
  const keyInput = document.querySelector("#ai-api-key");
  const key = readGeminiKey();
  if (key) {
    connectPanel.hidden = true;
    fillPanel.hidden = false;
    status.textContent = "";
    if (!chatHistory.length) {
      chatHistory.push({ role: "model", text: "Oi! 😊 Que bom te ver aqui! Me conta sobre você: seu nome, o cargo que você procura, suas experiências... Pode mandar tudo de uma vez ou ir conversando comigo — eu vou preenchendo seu currículo conforme a gente fala!" });
    }
    renderChatLog();
  } else {
    connectPanel.hidden = false;
    fillPanel.hidden = true;
    keyInput.value = "";
    status.textContent = "A IA do Gemini precisa de uma chave gratuita da sua conta Google.";
  }
}

document.querySelector("#ai-open-google-ai").addEventListener("click", () => {
  window.open("https://aistudio.google.com/app/apikey", "_blank", "noopener");
});

document.querySelector("#ai-save-key").addEventListener("click", async () => {
  const keyInput = document.querySelector("#ai-api-key");
  const key = keyInput.value.trim();
  const status = document.querySelector("#ai-status");
  if (!key) {
    status.textContent = "Cole a chave gerada no Google AI Studio para conectar.";
    return;
  }
  status.textContent = "Verificando conexão com o Gemini...";
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
    if (!response.ok) throw new Error("Chave inválida ou sem permissão.");
    saveGeminiKey(key);
    status.textContent = "Conectado! ✅";
    updateAiConnectState();
  } catch (error) {
    status.textContent = "Não foi possível conectar. Confira a chave e tente novamente.";
  }
});

aiPauseButton.addEventListener("click", () => {
  if (!aiPaused) {
    aiPaused = true;
    aiPauseStatus.hidden = false;
    if (activeAiRequestController) {
      aiPauseStatus.textContent = "Interrompendo a resposta...";
      activeAiRequestController.abort();
    } else {
      aiPauseStatus.textContent = "IA pausada. Toque em Retomar IA quando quiser continuar.";
    }
    updateAiControlState();
    return;
  }

  aiPaused = false;
  aiPauseStatus.hidden = true;
  const pendingTurn = pausedAiTurn;
  pausedAiTurn = null;
  updateAiControlState();
  if (pendingTurn) sendAiMessage(pendingTurn.message, pendingTurn.file, pendingTurn.userEntry);
});

function throwIfAiPaused() {
  if (aiPaused) {
    const error = new Error("A resposta foi pausada.");
    error.name = "AbortError";
    throw error;
  }
}

async function sendAiMessage(message, file, previousUserEntry = null) {
  const apiKey = readGeminiKey();
  if (!apiKey) { updateAiConnectState(); return; }
  if (!message && !file) return;
  const userText = [
    message || "Analise o currículo anexado e preencha as informações correspondentes no meu currículo.",
    file ? `[Arquivo anexado: ${file.name}]` : ""
  ].filter(Boolean).join("\n");

  const userEntry = previousUserEntry || { role: "user", text: userText };
  userEntry.text = userText;
  if (!previousUserEntry) chatHistory.push(userEntry);
  renderChatLog();
  aiTextInput.value = "";
  aiError.hidden = true;
  aiRequestInProgress = true;
  activeAiRequestController = new AbortController();
  updateAiControlState();
  const typingEntry = { role: "model", text: "..." };
  chatHistory.push(typingEntry);
  renderChatLog();

  try {
    userEntry.parts = [{ text: userText }];
    if (file) userEntry.parts.push(...await getAiFileParts(file));
    throwIfAiPaused();
    const systemInstruction = [
      "Você é o assistente de currículo dentro de um app brasileiro. Converse de forma natural, calorosa e informal (mas profissional) em português do Brasil, como um amigo que ajuda a montar o currículo.",
      "Pela conversa, você extrai as informações do usuário para preencher o currículo automaticamente.",
      "Se o usuário anexar um currículo, leia o arquivo e extraia os dados presentes para preencher o currículo. Não invente informações e mantenha os dados que não estiverem no arquivo.",
      "Formato OBRIGATÓRIO da resposta: um único objeto JSON (sem markdown, sem blocos de código) com duas chaves:",
      '{"reply": "sua resposta em conversa natural com o usuário", "resume": { ...campos do currículo... }}',
      "Campos possíveis em 'resume' (envie SOMENTE os campos com informação nova ou confirmada; omita os que você não souber):",
      '{"name":"","title":"","email":"","phone":"","landline":"","birthDate":"YYYY-MM-DD","address":"","city":"","state":"","postalCode":"","social":"","nationality":"","gender":"","civilStatus":"","summary":"","skills":[{"name":"","level":""}],"experience":[{"role":"","company":"","description":"","startDate":"YYYY-MM","endDate":"YYYY-MM","current":false}],"education":[{"course":"","institution":"","status":"Completo|Em andamento|Incompleto","description":"","startDate":"YYYY-MM","endDate":"YYYY-MM"}],"complementaryActivities":"","complementaryCourses":[{"name":"","institution":"","status":"Concluído|Cursando|Incompleto|Não informado"}]}',
      "Regras: datas em YYYY-MM (mês/ano) e birthDate em YYYY-MM-DD; nunca invente informações; em 'reply' você pode fazer perguntas para obter mais detalhes, dar sugestões e melhorar textos; se o usuário só conversar sem dar dados, 'resume' pode ser um objeto vazio {}.",
      "Currículo atual do usuário (para contexto):",
      JSON.stringify(data)
    ].join("\n");

    const contents = chatHistory.slice(0, -1).map((entry) => ({
      role: entry.role === "user" ? "user" : "model",
      parts: entry.parts || [{ text: entry.text }]
    }));

    async function findModel(key, signal) {
      const listResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`, { signal });
      throwIfAiPaused();
      if (!listResponse.ok) {
        const detail = await listResponse.text().catch(() => "");
        throwIfAiPaused();
        throw new Error(`não foi possível listar os modelos do Gemini (erro ${listResponse.status}). ${detail.slice(0, 160)}`);
      }
      const list = await listResponse.json();
      throwIfAiPaused();
      const usable = (list?.models || [])
        .filter((model) => Array.isArray(model.supportedGenerationMethods) && model.supportedGenerationMethods.includes("generateContent"))
        .map((model) => model.name.replace("models/", ""))
        .filter((name) => /flash/.test(name) && !/embedding|aqa|image|audio|tts|live/.test(name));
      return usable;
    }

    let response = null;
    let lastError = "";
    const modelNames = await findModel(apiKey, activeAiRequestController.signal);
    for (const model of modelNames) {
      throwIfAiPaused();
      const attempt = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: activeAiRequestController.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          generationConfig: { temperature: 0.7, responseMimeType: "application/json" }
        })
      });
      throwIfAiPaused();
      if (attempt.ok) { response = attempt; break; }
      const detail = await attempt.text().catch(() => "");
      throwIfAiPaused();
      lastError = `${model}: ${attempt.status} ${detail.slice(0, 120)}`;
    }
    if (!response) throw new Error(`nenhum modelo do Gemini respondeu (${lastError || "nenhum modelo disponível"}).`);
    userEntry.parts = [{ text: userText }];

    const payload = await response.json();
    throwIfAiPaused();
    const text = payload?.candidates?.[0]?.content?.parts?.map((part) => part.text).join("") || "";
    let parsed;
    try { parsed = JSON.parse(text); }
    catch { parsed = JSON.parse(text.replace(/^```(?:json)?|```$/gm, "").trim()); }
    if (!parsed || typeof parsed !== "object") throw new Error("A resposta do Gemini não pôde ser interpretada.");

    typingEntry.text = parsed.reply || "Prontinho! 😊";

    const updates = parsed.resume;
    if (updates && typeof updates === "object") {
      const merged = {};
      for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === undefined) continue;
        if (Array.isArray(value)) merged[key] = value;
        else if (typeof value === "string" && value.trim()) merged[key] = value.trim();
        else if (typeof value === "boolean") merged[key] = value;
      }
      if (Object.keys(merged).length) {
        const mergedCourses = typeof merged.complementaryCourses === "string"
          ? merged.complementaryCourses.split(/\n|;/).map((name) => name.replace(/^[•\-]\s*/, "").trim()).filter(Boolean).map((name) => ({ name, institution: "", status: "" }))
          : merged.complementaryCourses;
        data = { ...data, ...merged, complementaryCourses: mergedCourses || data.complementaryCourses, skills: Array.isArray(merged.skills) ? merged.skills : (data.skills || []) };
        setFormValues();
        saveData();
        typingEntry.text += " ✅ Atualizei seu currículo com isso!";
      }
    }
    if (file && selectedAiFile === file) {
      selectedAiFile = null;
      aiFileInput.value = "";
      updateAiFileSelection();
    }
  } catch (error) {
    userEntry.parts = [{ text: userText }];
    const typingIndex = chatHistory.indexOf(typingEntry);
    if (typingIndex >= 0) chatHistory.splice(typingIndex, 1);
    if (aiPaused) {
      pausedAiTurn = { message, file, userEntry };
      aiPauseStatus.textContent = "IA pausada. Seu pedido foi guardado e será processado novamente ao retomar.";
      aiError.hidden = true;
    } else {
      const userIndex = chatHistory.indexOf(userEntry);
      if (userIndex >= 0) chatHistory.splice(userIndex, 1);
      aiTextInput.value = message;
      aiError.textContent = `Não foi possível conversar: ${error.message}`;
      aiError.hidden = false;
    }
  } finally {
    aiRequestInProgress = false;
    activeAiRequestController = null;
    updateAiControlState();
    renderChatLog();
    if (!aiPaused && aiDialog.open) aiTextInput.focus();
  }
}

aiApplyButton.addEventListener("click", () => {
  const message = aiTextInput.value.trim();
  const file = selectedAiFile;
  if (!message && !file) return;
  sendAiMessage(message, file);
});

document.querySelector("#ai-fill-button").addEventListener("click", showAiDialog);
aiTextInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    aiApplyButton.click();
  }
});

async function initSync() {
  console.log("initSync chamado, syncEnabled:", syncEnabled, "auth:", !!auth);
  const user = await ensureAuthenticated();
  console.log("ensureAuthenticated retornou:", user ? user.uid : null);
  if (user && syncEnabled) {
    const lib = await loadLibraryFromFirestore();
    resumes = lib.resumes;
    trash = lib.trash;
    currentResumeId = lib.currentId || currentResumeId;
    const current = resumes.find((r) => r.id === currentResumeId);
    if (current) data = current.data;
    else if (resumes.length) { currentResumeId = resumes[0].id; data = resumes[0].data; }
    else {
      const local = readSavedData();
      const localLib = readResumeLibrary();
      if (localLib.resumes.length) {
        resumes = localLib.resumes;
        trash = localLib.trash;
        currentResumeId = localLib.currentId || currentResumeId;
        data = local;
        await persistResumeLibrary();
      } else {
        data = local;
      }
    }
    listenFirestoreLibrary();
  }
}
initSync();

